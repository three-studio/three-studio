import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import {
  SCENES_DIR,
  SCENE_FILE_SUFFIX,
  createNewScene,
  createSceneId,
  decodeScene,
  findScene,
  safeFileName,
  sceneName,
  serializeScene,
  unwrap,
  type CoreRegistries,
  type ProjectContents,
  type ProjectFile,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import type { SceneChange } from '@three-studio/host-api';
import { atomicWrite } from './atomicWrite';
import { resolveInside } from './paths';
import { ProjectError, readProject, type UpdateProject } from './projectFile';
import { discoverScenes } from './sceneScan';

/*
 * The five things that can be done to the scenes of a project: create one —
 * new, or holding a window's document, which is Save As — duplicate one,
 * rename one, delete one, and choose the one a project opens on.
 *
 * **Everything here addresses a scene by id** — `SceneDoc.id`, written into the
 * document when the scene is created.
 *
 * The list itself is not here any more: `scenes/` is the list, and
 * `discoverScenes` reads it. Every operation below is therefore a file
 * operation, plus a write of `startScene` when `startScene` is the thing that
 * moved. That is the whole of it.
 *
 * Four invariants used to live here, each held by hand. Three were about
 * keeping `project.json`'s copy of the directory honest and went with the copy:
 *
 * - **`startScene` is one of `scenes`** — `Project.load` falls back to the first
 *   scene now, so an id with no file costs nothing.
 * - **`BuildProfile.scenes` follows a deletion** — an id with no file is an
 *   export warning now, and the profile is not this module's business.
 * - **`loadingScene` follows a deletion** — a `Game` that cannot show its
 *   loading scene says so and goes straight to the target: "better than
 *   stopping because the interstitial is missing".
 *
 * All three had to tolerate an absent id anyway, because a scene deleted in the
 * Finder never comes through here. Once each tolerates it, doing the work
 * twice buys nothing, and the half that runs only sometimes is the half that
 * rots. Two rules survive, and neither is about a list:
 *
 * 1. **Names are unique.** Not for the machine's sake — nothing resolves
 *    through a name — but a script may name a scene, and two called `Boss` make
 *    that ambiguous. The disk permits it, since two folders under `scenes/` can
 *    hold a `Boss.scene.json` each; this refuses to be what creates it, and
 *    `resolveScene` takes the first by path order when it meets one anyway.
 * 2. **The last scene stays.** Not an invariant of a list — a property of
 *    `Project.load`, which has to hand a window a scene to show. It is the one
 *    refusal that stops the editor producing a project it cannot reopen, and it
 *    is why deleting the last scene is refused while the Finder may still do
 *    it: the Finder's version says so on the next open, in a sentence; a
 *    confirmed menu action that bricks a project does not get to.
 *
 * What this module does not do is edit scene documents. A window may have one
 * open with unsaved work, and a process writing into a file another window
 * holds is a data-loss path. Renaming is the one operation that touches a file
 * at all — it moves it, because the file name is the name.
 *
 * Each of the four writes below walks `scenes/` a second time afterwards rather
 * than splicing its own result into the list it already had. Splicing means a
 * second copy of the ordering and shadowing rules `discoverScenes` owns, and a
 * second copy of a rule is how two answers come to disagree — which is the
 * whole reason `project.json` stopped holding this list. `scenes.index.json`,
 * under `.studio/`, is what makes the second walk cheap.
 */

/**
 * A name reduced to what a file name can hold, and to what reads back as
 * itself.
 *
 * `sceneName` strips `.scene.json` *and* `.json`, so a scene called `Boss.json`
 * would produce `Boss.json.scene.json` and read back as `Boss`. Reducing to a
 * fixed point first is what keeps the two agreeing — and it matters more than
 * it did, because the name is now read back out of the path every time.
 */
function toSceneName(requested: string): string {
  // The name becomes a file name, so it goes through the one rule for those.
  // Empty comes back out of it, and `requireNameAvailable` is what refuses it.
  let name = safeFileName(requested);

  for (let next = sceneName(name); next !== name; next = sceneName(name)) name = next;
  return name;
}

/**
 * Where a scene called `name` lives, inside a given folder of the project.
 *
 * There used to be a search here for a file name nothing was using, which could
 * settle on `Boss 2.scene.json`. That was only possible while the name lived in
 * `project.json` and was free to disagree with the file — a scene called `Boss`
 * sitting in a file called `Boss 2`. The name is the file name now, so a name
 * that is taken is a path that is taken, and the answer is a refusal rather
 * than a second-best file the author never asked for.
 */
function scenePathIn(folder: string, name: string): string {
  return `${folder}/${name}${SCENE_FILE_SUFFIX}`;
}

/**
 * @param except Path of the scene allowed to hold the name — itself, when
 *   renaming. A path rather than an id, because two files can now claim one id.
 *
 * Compared without case: `Boss` and `boss` reading as two scenes to the editor
 * and as one to a script naming either is worse than refusing the second.
 */
function requireNameAvailable(
  scenes: readonly SceneEntry[],
  name: string,
  except?: string,
): void {
  if (name === '') throw new ProjectError('A scene name cannot be empty.');

  const taken = scenes.some(
    (entry) => entry.path !== except && entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) throw new ProjectError(`This project already has a scene called "${name}".`);
}

/**
 * Refuses a path that already holds a file, before anything is written there.
 *
 * The name check above only sees scenes that could be read, and a `.scene.json`
 * with broken JSON in it is not one of them — `discoverScenes` skips it so that
 * the project still opens. Without this, writing over it would be silent, and
 * somebody's unopenable scene is still somebody's scene.
 */
async function requireFree(projectPath: string, path: string): Promise<void> {
  try {
    await stat(resolveInside(projectPath, path));
  } catch {
    return;
  }
  throw new ProjectError(`"${path}" already exists in this project.`);
}

function requireScene(scenes: readonly SceneEntry[], sceneId: SceneId): SceneEntry {
  const entry = findScene(scenes, sceneId);
  if (!entry) throw new ProjectError(`"${sceneId}" is not a scene of this project.`);
  return entry;
}

/**
 * Moves `startScene` off a scene that has just been deleted.
 *
 * All that is left of the four references a deletion used to rewrite, and it is
 * here for a different reason than the other three were: not to keep a list
 * honest — `Project.load` falls back on its own — but so that `project.json`
 * goes on saying something true. A start scene that names a file nobody can
 * find is a line someone reads in a diff and has to go and check.
 *
 * @param remaining What is on disk after the file went, which is what says
 *   whether the id is really gone.
 */
function repointStartScene(
  project: ProjectFile,
  sceneId: SceneId,
  remaining: readonly SceneEntry[],
): ProjectFile {
  if (project.startScene !== sceneId) return project;
  // Still there: a second file claimed the same id — see `SceneEntry.shadowedBy`
  // — so removing one of the two did not remove the scene `startScene` names.
  if (findScene(remaining, sceneId)) return project;

  // `remaining` cannot be empty: deleting the last scene is refused. Were it
  // to be, the line keeps the id it had, which `Project.load` falls back from.
  return { ...project, startScene: remaining[0]?.id ?? project.startScene };
}

/**
 * A new scene, with what each module gives every one — or, given `contents`, a
 * window's document, which is how Save As writes its copy.
 *
 * `project.json` is not written at all: the file under `scenes/` **is** the
 * addition. That is the whole of what this task bought — a scene created here
 * and a scene copied in the Finder are now the same event.
 *
 * `contents` is written under the new scene's own id and name, never the ones
 * it carries, which are the original's. Two files claiming one id hide one of
 * them (`SceneEntry.shadowedBy`), and under the default name `Main Copy` the
 * copy sorts first: Save As, writing the document as it came over an empty
 * scene made here, put the original out of reach and left the window on an id
 * no file carried. It is Duplicate's reason for a fresh id, and it holds as
 * much for a copy made from a window as for one made from a file.
 *
 * Here rather than in a handler of its own, so the name rules stay in one
 * place; and one call rather than a create and a save, so a Save As that is
 * refused or fails leaves no empty scene behind in every window's menu.
 */
export async function createScene(
  registries: CoreRegistries,
  projectPath: string,
  name: string,
  contents: string | null,
): Promise<SceneChange> {
  // Read before anything is written, so a document that does not decode leaves
  // no file behind. Read as Duplicate reads its source: with a component type
  // this build does not know filed away untouched, so the round trip loses
  // nothing.
  const from = contents === null ? undefined : unwrap(decodeScene(registries, contents), name);
  const project = await readProject(projectPath);
  const { scenes } = await discoverScenes(projectPath);

  const newName = toSceneName(name);
  requireNameAvailable(scenes, newName);
  const path = scenePathIn(SCENES_DIR, newName);
  await requireFree(projectPath, path);

  // The document is authored first so it carries the id, rather than an id
  // being minted beside it that could drift from the one in the file.
  const document =
    from === undefined ? createNewScene(registries, newName) : { ...from, id: createSceneId(), name: newName };
  const scene: SceneEntry = { id: document.id, name: newName, path, shadowedBy: null };
  await writeSceneFile(projectPath, path, serializeScene(registries, document));

  return { project, ...(await discoverScenes(projectPath)), scene };
}

/**
 * Copies a scene under a new name, beside the file it copied.
 *
 * The copy gets its own document id: two files claiming one identity is the
 * kind of aliasing that surfaces much later, and it is now the identity the
 * whole project references. `SceneEntry.shadowedBy` exists because the Finder
 * will make one of those anyway; the editor will not, here or in a Save As,
 * which `createScene` gives a fresh id for the same reason.
 */
export async function duplicateScene(
  registries: CoreRegistries,
  projectPath: string,
  sceneId: SceneId,
  name: string,
): Promise<SceneChange> {
  const project = await readProject(projectPath);
  const { scenes } = await discoverScenes(projectPath);
  const source = requireScene(scenes, sceneId);

  const copyName = toSceneName(name);
  requireNameAvailable(scenes, copyName);
  const path = scenePathIn(posix.dirname(source.path), copyName);
  await requireFree(projectPath, path);

  const document = unwrap(
    decodeScene(registries, await readFile(resolveInside(projectPath, source.path), 'utf8')),
    source.path,
  );
  const scene: SceneEntry = { id: createSceneId(), name: copyName, path, shadowedBy: null };
  await writeSceneFile(
    projectPath,
    path,
    serializeScene(registries, { ...document, id: scene.id, name: copyName }),
  );

  return { project, ...(await discoverScenes(projectPath)), scene };
}

/**
 * Moves the file, and rewrites nothing else.
 *
 * The file name is the name, so this is what renaming is. No reference moves
 * with it — every one of them is an id — which is why a rename that
 * changes where a scene lives still costs one write and breaks nothing. The
 * file used to stay put and the label move instead, and the price was that the
 * Finder and the editor disagreed about the name of every renamed scene.
 *
 * The window showing the scene has to adopt the path out of the result; see
 * `renameCurrentScene`.
 */
export async function renameScene(
  projectPath: string,
  sceneId: SceneId,
  name: string,
): Promise<SceneChange> {
  const project = await readProject(projectPath);
  const discovered = await discoverScenes(projectPath);
  const { scenes } = discovered;
  const current = requireScene(scenes, sceneId);

  const newName = toSceneName(name);
  requireNameAvailable(scenes, newName, current.path);
  if (newName === current.name) return { project, ...discovered, scene: current };

  // Stays in the folder it was in: moving a scene between folders is a thing
  // the Finder does, and giving it a second meaning here would make a rename
  // do two things at once.
  const path = scenePathIn(posix.dirname(current.path), newName);
  // A change of case is a rename of the file onto itself where the volume is
  // case-insensitive, which is macOS and Windows by default. `stat` finds the
  // target there because it *is* the source, so checking would refuse the one
  // rename that is certainly safe.
  if (path.toLowerCase() !== current.path.toLowerCase()) {
    await requireFree(projectPath, path);
  }
  await rename(resolveInside(projectPath, current.path), resolveInside(projectPath, path));

  const scene: SceneEntry = { ...current, name: newName, path };
  return { project, ...(await discoverScenes(projectPath)), scene };
}

export async function deleteScene(
  projectPath: string,
  update: UpdateProject,
  sceneId: SceneId,
): Promise<ProjectContents> {
  let remaining: Pick<ProjectContents, 'scenes' | 'refusedScenes'> = { scenes: [], refusedScenes: [] };

  // The whole operation is inside the queue, the refusal below included. That
  // is the difference between this and `setStartScene`, which checks outside:
  // there, the worst a check gone stale costs is a `startScene` naming a file
  // another window has taken away, and `Project.load` falls back from that. Here
  // it is a project with no scenes at all, which `Project.load` cannot show —
  // and two windows each deleting one of the last two would each have seen two.
  const project = await update(async (current) => {
    const { scenes } = await discoverScenes(projectPath);
    const scene = requireScene(scenes, sceneId);
    if (scenes.length <= 1) {
      // The one refusal that survived the registry, and the only one here that
      // is not about a file: `Project.load` has to hand a window a scene to
      // show, and throws for a project with no scenes. Letting this through
      // would mean a confirmed menu action that leaves a project unopenable —
      // worse than the Finder doing the same thing, which at least says so on
      // the next open.
      throw new ProjectError('A project needs a scene; this is the last scene.');
    }

    // The file first, then the project file — the reverse of the old order,
    // and for the reason that reversed it: what the project should say about
    // its start scene depends on what is left on disk, so the disk goes first
    // and is then read back. A crash between the two leaves a project that
    // opens, since nothing in it has to name a file that exists.
    await rm(resolveInside(projectPath, scene.path), { force: true });
    remaining = await discoverScenes(projectPath);
    // Returning `current` unchanged is what stops a delete that did not touch
    // the start scene from writing at all; see `updateQueue`.
    return repointStartScene(current, sceneId, remaining.scenes);
  });
  return { project, ...remaining };
}

export async function setStartScene(
  projectPath: string,
  update: UpdateProject,
  sceneId: SceneId,
): Promise<ProjectContents> {
  const discovered = await discoverScenes(projectPath);
  requireScene(discovered.scenes, sceneId);

  const project = await update((current) => ({ ...current, startScene: sceneId }));
  return { project, ...discovered };
}

/** Whole or not at all, like every other write to a project. See `atomicWrite`. */
async function writeSceneFile(
  projectPath: string,
  scenePath: string,
  contents: string,
): Promise<void> {
  const target = resolveInside(projectPath, scenePath);
  await mkdir(dirname(target), { recursive: true });
  await atomicWrite(target, contents);
}
