import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  ASSETS_DIR,
  CACHE_DIR,
  ENGINE_VERSION,
  PROJECT_FILE_NAME,
  PROJECT_FORMAT_VERSION,
  SCENES_DIR,
  SCENE_FILE_SUFFIX,
  assetKindInfo,
  createStarterScene,
  findScene,
  safeFileName,
  serializeScene,
  unwrap,
  writeSettings,
  type CoreRegistries,
  type OpenProject,
  type ProjectContents,
  type ProjectFile,
  type SceneId,
  type SettingsJson,
} from '@three-studio/core';
import type { SceneChange } from '@three-studio/host-api';
import { atomicWrite } from './atomicWrite';
import { MissingFileError, isNotFound, resolveInside } from './paths';
import { ProjectError, projectSettings, readProject, updateQueue } from './projectFile';
import { createScene, deleteScene, duplicateScene, renameScene, setStartScene } from './scenes';
import { discoverScenes } from './sceneScan';
import { writeScriptTsconfig } from './scriptConfig';

const DEFAULT_SCENE_PATH = `${SCENES_DIR}/main${SCENE_FILE_SUFFIX}`;

/**
 * A project open on disk, and every door to it.
 *
 * An object, because an open project has a state and a lifetime: the queue that
 * writes its file, which nothing outside can reach, and which has to be the only
 * one. Its methods keep the folder and the registries out of every call.
 *
 * The disk stays the truth. Nothing of `project.json` or of `scenes/` is held
 * between two calls, so what the Finder, git or an editor of text changed is
 * read by the next one, and a project of another format is refused at whichever
 * door it is met (`readProject`).
 */
export interface Project {
  /** The project's folder, absolute: its identity, and the root a window's paths resolve inside. */
  readonly path: string;
  /**
   * What a window shows as it opens: the project file, the scenes, and one
   * scene's text.
   *
   * @param wanted Id of a scene of this project, shown instead of its start
   *   scene. How a window reopens on the scene it was showing, and how a second
   *   window opens on a different one. Ignored when the project no longer has
   *   it: a stale URL must not make a project refuse to open.
   */
  load(wanted: SceneId | null): Promise<OpenProject>;
  /**
   * Reads one scene.
   *
   * What a running game asks for when it moves to the next one, and what Revert
   * Scene reads back into the window's document. The renderer names the path, so
   * it is proved to stay inside the project, as everything else it can name.
   *
   * A file that is not there is said in words, by its place in the project: it
   * was moved or deleted outside the editor, and Node's `ENOENT` with an absolute
   * path is not something a toast should show.
   */
  readScene(scenePath: string): Promise<string>;
  /**
   * Writes a scene, whole or not at all.
   *
   * A crash or a full disk part-way through a direct write would leave the user
   * with a truncated scene and no copy of the original — the one failure mode an
   * editor must not have. See `atomicWrite`.
   */
  saveScene(scenePath: string, contents: string): Promise<void>;
  /** A new scene, empty, or holding `contents`: a window's document, which is Save As. */
  createScene(name: string, contents: string | null): Promise<SceneChange>;
  duplicateScene(sceneId: SceneId, name: string): Promise<SceneChange>;
  renameScene(sceneId: SceneId, name: string): Promise<SceneChange>;
  deleteScene(sceneId: SceneId): Promise<ProjectContents>;
  setStartScene(sceneId: SceneId): Promise<ProjectContents>;
  /** Writes the settings `change` names, each decoded by its registered setting, and leaves every other as found. */
  setSettings(change: SettingsJson): Promise<ProjectContents>;
}

/** Lays a new project out on disk, in a folder of its own inside `directory`, and opens it. */
export async function createProject(
  registries: CoreRegistries,
  name: string,
  directory: string,
): Promise<Project> {
  const trimmed = name.trim();
  if (trimmed === '') throw new ProjectError('Project name cannot be empty.');

  const projectPath = resolve(directory, sanitizeFolderName(trimmed));
  if (await exists(projectPath)) {
    throw new ProjectError(`"${basename(projectPath)}" already exists in that folder.`);
  }

  await mkdir(join(projectPath, SCENES_DIR), { recursive: true });
  await mkdir(join(projectPath, CACHE_DIR), { recursive: true });
  // Taken from the importers rather than listed here. The list that used to be
  // here named four of the seven: `prefabs`, `shaders` and `audio` each had an
  // importer and no folder, so the one place an author would look for them was
  // the one place they were not — and a new importer would have landed the same
  // way. A `Set` because nothing stops two kinds sharing a directory.
  for (const directory of new Set([...assetKindInfo(registries).values()].map((it) => it.directory))) {
    await mkdir(join(projectPath, ASSETS_DIR, directory), { recursive: true });
  }

  // The document carries its own identity, and `startScene` adopts it rather
  // than a second id being minted here that could drift from the one in the
  // file.
  const starter = createStarterScene();
  const project: ProjectFile = {
    version: PROJECT_FORMAT_VERSION,
    name: trimmed,
    engineVersion: ENGINE_VERSION,
    startScene: starter.id,
    // Every setting at its default: a file holds only what someone chose.
    settings: {},
  };

  await writeFile(join(projectPath, PROJECT_FILE_NAME), JSON.stringify(project, null, 2), 'utf8');
  await writeFile(join(projectPath, DEFAULT_SCENE_PATH), serializeScene(registries, starter), 'utf8');
  // Two files, and they are not the same promise. The root one is the author's
  // to edit — they will add their own rules to it — and it exists because a
  // project put into git without one commits its own build cache, which is the
  // default outcome for anyone who does not already know the folder is there.
  // The one inside `.studio/` is the editor's guarantee about its own
  // directory, and it still holds when the root file has been rewritten or the
  // cache has been copied somewhere else. Nothing in there belongs in git: it
  // is build output and thumbnails.
  await writeFile(join(projectPath, '.gitignore'), `${CACHE_DIR}/\n`, 'utf8');
  await writeFile(join(projectPath, CACHE_DIR, '.gitignore'), '*\n', 'utf8');

  return projectAt(registries, projectPath);
}

/** Opens the project in a folder. Refused, with its diagnostics, when its file or one of its settings does not read. */
export async function openProject(registries: CoreRegistries, path: string): Promise<Project> {
  const projectPath = resolve(path);
  projectSettings(registries, projectPath, await readProject(projectPath));
  return projectAt(registries, projectPath);
}

async function projectAt(registries: CoreRegistries, path: string): Promise<Project> {
  // Written each time a project opens, so the config tracks the editor version
  // rather than whatever shipped when the project was first created. The typings
  // it includes are the window's to write, from the registries it runs.
  await writeScriptTsconfig(path).catch(() => undefined);
  const update = updateQueue(path);

  return {
    path,

    async load(wanted) {
      const project = await readProject(path);
      projectSettings(registries, path, project);
      const found = await discoverScenes(path);

      // Both lookups fall through rather than failing. `startScene` names a file
      // that can be deleted in the Finder, and this is the fallback that stops one
      // stale line from making a project unopenable.
      const entry =
        (wanted === null ? undefined : findScene(found.scenes, wanted)) ??
        findScene(found.scenes, project.startScene) ??
        found.scenes[0];
      if (!entry) throw new ProjectError('This project has no scenes.');

      let sceneJson: string;
      try {
        sceneJson = await readFile(resolveInside(path, entry.path), 'utf8');
      } catch {
        throw new ProjectError(`Scene "${entry.name}" is missing from the project.`);
      }

      const summary = { name: project.name, path, lastOpenedAt: Date.now() };
      return { project, ...found, summary, scenePath: entry.path, sceneId: entry.id, sceneJson };
    },

    async readScene(scenePath) {
      await readProject(path);
      try {
        return await readFile(resolveInside(path, scenePath), 'utf8');
      } catch (cause) {
        throw isNotFound(cause) ? new MissingFileError(scenePath) : cause;
      }
    },

    async saveScene(scenePath, contents) {
      await readProject(path);
      await atomicWrite(resolveInside(path, scenePath), contents);
    },

    createScene: (name, contents) => createScene(registries, path, name, contents),
    duplicateScene: (sceneId, name) => duplicateScene(registries, path, sceneId, name),
    renameScene: (sceneId, name) => renameScene(path, sceneId, name),
    deleteScene: (sceneId) => deleteScene(path, update, sceneId),
    setStartScene: (sceneId) => setStartScene(path, update, sceneId),

    async setSettings(change) {
      // Applied to the file as it is inside the queue, not to a window's copy: it
      // may have moved on since the dialog opened.
      const project = await update((current) => ({
        ...current,
        settings: unwrap(writeSettings(registries, 'project', current.settings, change), 'Project settings'),
      }));
      return { project, ...(await discoverScenes(path)) };
    },
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** The one file-name rule, plus what a project with no name left is called. */
function sanitizeFolderName(name: string): string {
  return safeFileName(name) || 'Untitled Project';
}
