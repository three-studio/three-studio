import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_BUILD_PROFILE_ID,
  PROJECT_FILE_NAME,
  PROJECT_FORMAT_VERSION,
  SCENES_DIR,
  assertDefined,
  buildProfiles,
  createEmptyScene,
  createEntity,
  withSetting,
  decodeScene,
  fixedId,
  serializeScene,
  type EntityId,
  type ProjectFile,
  type SceneDoc,
  type SceneId,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../src/host';
import { openProject, type Project } from '../src/project';
import { readProject } from '../src/projectFile';
import { discoverScenes } from '../src/sceneScan';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * The five operations on the scenes of a project, each one a file operation
 * plus a write of `startScene` when `startScene` is what moved.
 *
 * All four of the invariants these used to hold by hand are gone or explained:
 * three were about keeping `project.json`'s copy of `scenes/` honest, and what
 * is pinned in their place is that nothing rewrites those references any more
 * and nothing needs it to. What survives is the pair that was never about a
 * list — names stay unique, the last scene stays — and the thing the move to
 * disk made true of a rename: the file moves, and no reference moves with it.
 */

/** A project on disk with the named scenes, opened; the first is the start scene. */
async function projectWith(names: readonly string[]): Promise<Project> {
  const root = await mkdtemp(join(tmpdir(), 'studio-scenes-'));
  await mkdir(join(root, SCENES_DIR), { recursive: true });

  const ids: SceneId[] = [];
  for (const name of names) {
    const document = createEmptyScene(name);
    await writeFile(
      join(root, SCENES_DIR, `${name}.scene.json`),
      serializeScene(registries, document),
      'utf8',
    );
    ids.push(document.id);
  }

  // Through the factories, not a second copy of the defaults: this block was
  // one, and it went stale the day `basePath` was added to `BuildProfile`
  // without anything noticing — these files were outside `typecheck`'s reach.
  // The profile does need its scenes filled in, because what a delete does to
  // that list is half of what is pinned below.
  const profiles = buildProfiles.default.map((profile) => (profile.id === DEFAULT_BUILD_PROFILE_ID ? { ...profile, scenes: ids } : profile));

  const file: ProjectFile = {
    version: PROJECT_FORMAT_VERSION,
    name: 'Registry',
    engineVersion: '0.1.0',
    startScene: assertDefined(ids[0], 'the first scene'),
    settings: withSetting({}, buildProfiles, profiles),
  };
  await writeFile(join(root, PROJECT_FILE_NAME), JSON.stringify(file, null, 2), 'utf8');
  return openProject(host, root);
}

async function idOf(project: Project, name: string): Promise<SceneId> {
  const { scenes } = await discoverScenes(project.path);
  return assertDefined(scenes.find((scene) => scene.name === name), `the scene ${name}`).id;
}

async function sceneFiles(project: Project): Promise<string[]> {
  return (await readdir(join(project.path, SCENES_DIR))).sort();
}

/** A scene as its file holds it. */
async function documentAt(project: Project, scenePath: string): Promise<SceneDoc> {
  return unwrap(decodeScene(registries, await readFile(join(project.path, scenePath), 'utf8')), scenePath);
}

/** The default profile's scenes as the file holds them, read as written. */
function profileScenes(file: ProjectFile): unknown {
  return file.settings['project-build.profiles'];
}

describe('a scene is addressed by id, never by name or path', () => {
  /*
   * The whole point. Before this, `startScene`, `loadingScene` and every build
   * profile held a path or a name, so renaming meant rewriting all of them —
   * and missing one meant a project that opened on the wrong scene, or a build
   * missing a level, with nothing to connect the failure to the rename.
   */
  it('renames by moving the file, and rewrites no reference', async () => {
    const project = await projectWith(['main', 'Boss']);
    const boss = await idOf(project, 'Boss');
    await project.setStartScene(boss);

    const before = await readProject(project.path);
    const { scene } = await project.renameScene(boss, 'Arena');
    const after = await readProject(project.path);

    expect(scene.id).toBe(boss);
    expect(scene.name).toBe('Arena');
    // The file is what moved. That is what a rename *is* now: the name is read
    // back off the path, so the two can no longer disagree.
    expect(scene.path).toBe(`${SCENES_DIR}/Arena.scene.json`);
    expect(await sceneFiles(project)).toEqual(['Arena.scene.json', 'main.scene.json']);
    // And nothing else was touched, because every reference is an id.
    expect(after.startScene).toBe(boss);
    expect(profileScenes(after)).toEqual(profileScenes(before));
  });

  it('keeps a loading scene through a rename, because it holds an id', async () => {
    const project = await projectWith(['main', 'Boss']);
    const boss = await idOf(project, 'Boss');

    await project.setSettings({ 'scenes.loading': boss });

    await project.renameScene(boss, 'Arena');
    expect((await readProject(project.path)).settings['scenes.loading']).toBe(boss);
  });

  it('takes the id from the scene document, so a file says which scene it is', async () => {
    const project = await projectWith(['main']);
    const { scene } = await project.createScene('Arena', null);

    const document = await documentAt(project, scene.path);
    expect(document.id).toBe(scene.id);
  });
});

describe('scene names are unique in a project', () => {
  /*
   * Not for the machine's sake — nothing resolves through a name — but a script
   * may name a scene, and two called `Boss` make that ambiguous. Refused here
   * rather than made unique, because a name is a file name now: silently
   * settling on `Boss 2` would hand back a scene called something else.
   */
  it('refuses a new scene whose name is already taken', async () => {
    const project = await projectWith(['main', 'Boss']);

    await expect(project.createScene('Boss', null)).rejects.toThrow(/already/i);
    expect(await sceneFiles(project)).toEqual(['Boss.scene.json', 'main.scene.json']);
  });

  it('refuses a rename onto a name another scene holds', async () => {
    const project = await projectWith(['main', 'Boss']);
    await expect(project.renameScene(await idOf(project, 'main'), 'Boss')).rejects.toThrow(/already/i);
  });

  it('compares without case, because two files cannot differ by case alone', async () => {
    const project = await projectWith(['main', 'Boss']);
    await expect(project.createScene('boss', null)).rejects.toThrow(/already/i);
  });

  it('lets a scene keep its own name through a change of case', async () => {
    const project = await projectWith(['main', 'Boss']);
    const { scene } = await project.renameScene(await idOf(project, 'Boss'), 'boss');
    expect(scene.name).toBe('boss');
    expect(scene.path).toBe(`${SCENES_DIR}/boss.scene.json`);
  });

  /*
   * The reverse of what the registry did here. A name used to stay attached to
   * the file its first holder was created in, so reusing it needed a second
   * file — `Boss 2.scene.json` for a scene called `Boss`. The file moves with
   * the name now, so the name is genuinely free and the obvious file is too.
   */
  it('frees the file when a scene is renamed away from it', async () => {
    const project = await projectWith(['main', 'Boss']);
    await project.renameScene(await idOf(project, 'Boss'), 'Arena');

    const { scene } = await project.createScene('Boss', null);
    expect(scene.name).toBe('Boss');
    expect(scene.path).toBe(`${SCENES_DIR}/Boss.scene.json`);
  });

  /*
   * `sceneName` strips `.scene.json` *and* `.json`, so a name that already
   * looks like a file name has to be reduced to a fixed point before it becomes
   * one. Without that, `Boss.json` would be written to `Boss.json.scene.json`
   * and read back as `Boss` — and since the path is now the only source of the
   * name, that is not a label disagreeing with a file, it is the scene being
   * called something other than what was asked for. `Boss.scene.json` is worse
   * still: it would read back as `Boss.scene`.
   */
  it('reduces a name that is already a file name to what it reads back as', async () => {
    const project = await projectWith(['main']);

    const { scene } = await project.createScene('Boss.json', null);
    expect(scene.name).toBe('Boss');
    expect(scene.path).toBe(`${SCENES_DIR}/Boss.scene.json`);
    // The whole point of the fixed point: the name survives the round trip
    // through the file it was written to.
    expect((await discoverScenes(project.path)).scenes.map((entry) => entry.name)).toContain('Boss');
  });

  it('refuses a name that is nothing but punctuation', async () => {
    const project = await projectWith(['main']);
    await expect(project.createScene('   ', null)).rejects.toThrow(/name/i);
  });

  /*
   * A `.scene.json` the walk skipped — broken JSON — is not in the list the
   * name check reads, so nothing above sees it. Writing over it would be
   * silent, and somebody's unopenable scene is still somebody's scene.
   */
  it('refuses to write over a scene file it could not read', async () => {
    const project = await projectWith(['main']);
    await writeFile(join(project.path, SCENES_DIR, 'Arena.scene.json'), '{ not json', 'utf8');

    await expect(project.createScene('Arena', null)).rejects.toThrow(/already exists/i);
    expect(await readFile(join(project.path, SCENES_DIR, 'Arena.scene.json'), 'utf8')).toBe('{ not json');
  });
});

describe('the start scene is always one of the scenes', () => {
  it('repoints when the start scene is deleted', async () => {
    const project = await projectWith(['main', 'Boss']);
    const boss = await idOf(project, 'Boss');
    const { project: file, scenes } = await project.deleteScene(await idOf(project, 'main'));

    expect(file.startScene).toBe(boss);
    expect(scenes.map((scene) => scene.id)).toEqual([boss]);
  });

  it('refuses to start on a scene the project does not have', async () => {
    const project = await projectWith(['main']);
    await expect(project.setStartScene(fixedId('scene', 'not-an-id'))).rejects.toThrow(/not a scene/i);
  });
});

describe('what a deletion no longer rewrites', () => {
  /*
   * A deletion used to walk the build profiles and the loading scene and take
   * the id out of both. It stopped, because both had to tolerate an id with no
   * file anyway — a scene deleted in the Finder never comes through here — and
   * once they tolerate it, doing the work in the one path that runs sometimes
   * buys nothing and rots quietly. The tolerance is what is pinned instead.
   */
  it('leaves a build profile naming the deleted scene alone', async () => {
    const project = await projectWith(['main', 'Boss']);
    const before = profileScenes(await readProject(project.path));
    await project.deleteScene(await idOf(project, 'Boss'));

    // Untouched — and the export says so, rather than the deletion pre-empting
    // it. See `exportBuild.test.ts`: a profile naming a scene that is gone is a
    // warning on the build, not a refusal and not a silent edit.
    expect(profileScenes(await readProject(project.path))).toEqual(before);
  });

  it('leaves a loading scene naming the deleted scene alone, and still opens', async () => {
    const project = await projectWith(['main', 'Boss']);
    const boss = await idOf(project, 'Boss');

    await project.setSettings({ 'scenes.loading': boss });
    await project.deleteScene(boss);

    // A `Game` that cannot read its loading scene says so and goes straight
    // to the target — "better than stopping because the
    // interstitial is missing". So this line costs nothing, and the project
    // opens with it in place.
    expect((await readProject(project.path)).settings['scenes.loading']).toBe(boss);
    expect((await project.load(null)).sceneId).toBe(await idOf(project, 'main'));
  });

  /*
   * The other half of the same idea: a delete that moves nothing in the project
   * file does not write it. A project appearing in someone's diff with identical
   * bytes is noise, and it is the kind that teaches people to stop reading them.
   */
  it('does not write the project file when the start scene did not move', async () => {
    const project = await projectWith(['main', 'Boss']);
    const before = await readFile(join(project.path, PROJECT_FILE_NAME), 'utf8');

    await project.deleteScene(await idOf(project, 'Boss'));
    expect(await readFile(join(project.path, PROJECT_FILE_NAME), 'utf8')).toBe(before);
  });
});

describe('a project always has a scene', () => {
  it('refuses to delete the last one', async () => {
    const project = await projectWith(['main']);
    // `Project.load` throws for a project with no scenes, so this would produce
    // one that cannot be opened again.
    await expect(project.deleteScene(await idOf(project, 'main'))).rejects.toThrow(/last scene/i);
    expect(await sceneFiles(project)).toEqual(['main.scene.json']);
  });
});

describe('what these operations write', () => {
  /*
   * A new scene used to start with an empty entity called `Scene`, for the
   * scripts that belong to the level. In the Hierarchy it read as the scene
   * itself, and deleting it changed nothing. The Hierarchy names the scene in a
   * line of its own now, and a level script goes on an Empty.
   */
  it('gives a new scene no entity, not even one standing for the scene', async () => {
    const project = await projectWith(['main']);
    const { scene } = await project.createScene('Arena', null);

    const document = await documentAt(project, scene.path);
    expect(document.rootOrder).toEqual([]);
    expect(document.entities.size).toBe(0);
    expect(document.name).toBe('Arena');
  });

  it('gives a duplicate its own id, so the two are not one scene', async () => {
    const project = await projectWith(['main']);
    const main = await idOf(project, 'main');
    const { scene } = await project.duplicateScene(main, 'Main Copy');

    const original = await documentAt(project, `${SCENES_DIR}/main.scene.json`);
    const copy = await documentAt(project, scene.path);

    expect(scene.id).not.toBe(main);
    expect(copy.id).toBe(scene.id);
    expect(copy.name).toBe('Main Copy');
    expect(copy.entities.size).toBe(original.entities.size);
  });

  /*
   * Save As: a window's document, handed over whole. It still carries the
   * original's id and name, and written as it came, the copy and the original
   * claimed one scene — under the default name the copy sorts first, so the
   * original was the file that went out of reach.
   */
  describe('a scene made from a window’s document', () => {
    async function savedAs(project: Project): Promise<{ document: string; wall: EntityId }> {
      const document = await documentAt(project, `${SCENES_DIR}/main.scene.json`);
      const wall = createEntity('Wall');
      document.entities.set(wall.entity.id, wall.entity);
      document.rootOrder.push(wall.entity.id);
      return { document: serializeScene(registries, document), wall: wall.entity.id };
    }

    it('gets its own id and name, and the contents it was handed', async () => {
      const project = await projectWith(['main']);
      const main = await idOf(project, 'main');
      const before = await readFile(join(project.path, `${SCENES_DIR}/main.scene.json`), 'utf8');
      const { document, wall } = await savedAs(project);

      const { scene } = await project.createScene('Main Copy', document);

      const copy = await documentAt(project, scene.path);
      expect(copy.id).toBe(scene.id);
      expect(copy.id).not.toBe(main);
      expect(copy.name).toBe('Main Copy');
      expect(copy.entities.get(wall)?.name).toBe('Wall');
      expect(await readFile(join(project.path, `${SCENES_DIR}/main.scene.json`), 'utf8')).toBe(before);
    });

    it('leaves no file shadowed', async () => {
      const project = await projectWith(['main']);
      const { document } = await savedAs(project);

      await project.createScene('Main Copy', document);

      const scenes = (await discoverScenes(project.path)).scenes;
      expect(scenes.map((entry) => entry.name)).toEqual(['Main Copy', 'main']);
      expect(scenes.map((entry) => entry.shadowedBy)).toEqual([null, null]);
      expect(new Set(scenes.map((entry) => entry.id)).size).toBe(2);
    });

    it('writes nothing when the document does not read', async () => {
      const project = await projectWith(['main']);

      await expect(project.createScene('Broken', '{')).rejects.toThrow();

      expect(await sceneFiles(project)).toEqual(['main.scene.json']);
    });
  });

  /*
   * The file is the addition. Nothing is written to `project.json` at all,
   * which is why a scene created here and a scene copied in the Finder are now
   * the same event — and why two people adding one no longer collide.
   */
  it('adds a scene without touching the project file', async () => {
    const project = await projectWith(['main']);
    const before = await readFile(join(project.path, PROJECT_FILE_NAME), 'utf8');

    const { project: file, scenes, scene } = await project.createScene('Arena', null);

    expect(await readFile(join(project.path, PROJECT_FILE_NAME), 'utf8')).toBe(before);
    expect(file).toEqual(await readProject(project.path));
    // Path order, which is where the new file falls — not the order it was
    // added in, because nothing records that any more.
    expect(scenes.map((entry) => entry.name)).toEqual(['Arena', 'main']);
    expect(scene.path).toBe(`${SCENES_DIR}/Arena.scene.json`);
    // A new scene is not the start scene: that is a separate, deliberate choice.
    expect(file.startScene).toBe(await idOf(project, 'main'));
  });
});
