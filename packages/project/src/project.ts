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
  formatDiagnostics,
  safeFileName,
  scriptKind,
  serializeScene,
  unwrap,
  writeSettings,
  type AssetFolderChange,
  type AssetId,
  type AssetImportResult,
  type AssetSnapshot,
  type BuildProfile,
  type ImportPlanItem,
  type ImportSessionState,
  type OpenProject,
  type ReceivedLaunch,
  type ProjectContents,
  type ProjectFile,
  type SceneId,
  type SettingsJson,
} from '@three-studio/core';
import type { ExportProgress, ExportResult, SceneChange, ScriptBuildResult } from '@three-studio/host-api';
import type { FolderChange } from './assets/assetChange';
import { AssetError } from './assets/assetFiles';
import { createAssetIndex } from './assets/assetIndex';
import { createDocument, saveDocument } from './assets/assetLibraries';
import { createAssetFolder, moveAsset, removeAsset, removeAssetFolder, renameAssetFolder } from './assets/assetMutations';
import { applyAssetSettings } from './assets/assetScan';
import { atomicWrite } from './atomicWrite';
import { buildProfileOf, exportBuild } from './build/exportBuild';
import type { ProjectHost } from './host';
import { ImportSession } from './import/ImportSession';
import { prepareLaunch, type Launch } from './launch/launch';
import { MissingFileError, isNotFound, resolveInside } from './paths';
import { ProjectError, projectSettings, readProject, updateQueue } from './projectFile';
import { createScene, deleteScene, duplicateScene, renameScene, setStartScene } from './scenes';
import { discoverScenes } from './sceneScan';
import { writeScriptTsconfig } from './scriptConfig';
import { compileScripts, createScript, writeScriptTypings } from './scripts/scripts';

const DEFAULT_SCENE_PATH = `${SCENES_DIR}/main${SCENE_FILE_SUFFIX}`;

/**
 * A project open on disk, and every door to it.
 *
 * An object, because an open project has a state and a lifetime: the queue that
 * writes its file, which nothing outside can reach, and which has to be the only
 * one; what it holds of `assets/`, and the queue of whatever writes there; the
 * imports a dialog is still deciding, and the folders its exports are writing
 * into, which end with it. Its methods keep the folder and what the host gave
 * out of every call.
 *
 * The disk stays the truth. Nothing of `project.json` or of `scenes/` is held
 * between two calls, so what the Finder, git or an editor of text changed is
 * read by the next one, and a project of another format is refused at whichever
 * door it is met (`readProject`). `assets/` is held, thousands of files walked
 * for a rename being what it cost not to: it is looked at again before anything
 * is compiled, shipped or launched from it.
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

  /**
   * Looks at the folder again, for what the Finder, git or a text editor did
   * there: its assets' changes are told as any other, and `project.json` and
   * the scenes are the answer. Rejects, with why, a `project.json` this build
   * does not read. One look serves whoever asks before it has begun.
   */
  rescan(): Promise<ProjectContents>;

  /**
   * What is in `assets/`, each file with its sidecar, written where it was
   * missing, and each library document as its file's text, which whoever asked
   * decodes with its own registries. Walked once, then held.
   *
   * What changes after it is told to the host (`ProjectHost.onAssetsChanged`),
   * whichever member changed it: each of those below answers the number of the
   * delta it led to, already told, and nothing of what it did.
   */
  listAssets(): Promise<AssetSnapshot>;
  /** Applies settings to an asset, decoded by its kind, and makes the copy they ask for. */
  setAssetSettings(assetPath: string, settings: unknown): Promise<number>;
  moveAsset(assetPath: string, folder: string): Promise<number>;
  removeAsset(assetPath: string): Promise<number>;
  createAssetFolder(folder: string): Promise<AssetFolderChange>;
  renameAssetFolder(folder: string, name: string): Promise<AssetFolderChange>;
  removeAssetFolder(folder: string): Promise<number>;
  /** In `folder`, or, left out or `''`, in the kind's own. */
  createDocument(kind: string, name: string, text: string, assetId: AssetId, folder?: string): Promise<number>;
  saveDocument(kind: string, assetPath: string, text: string): Promise<number>;
  /**
   * Runs `work`, which writes in `assets/` what no member above does, in the
   * turn of whatever writes there, then looks at the folder: every window hears
   * what was written, whether `work` finished or threw, and the caller gets its
   * answer or its error.
   *
   * Never from inside another's `work`, whose turn would wait for itself.
   */
  writeAssets<T>(work: () => Promise<T>): Promise<T>;

  /** Stages files from anywhere on the disk, and writes nothing: the import a dialog then decides. */
  openImport(sourcePaths: readonly string[], folder: string): Promise<ImportSessionState>;
  /**
   * Runs the import a dialog confirmed, and spends it.
   *
   * Finished or thrown, it is over: its files were staged against the assets
   * this very call has just changed, so a second commit would settle names
   * against a list one import out of date — and an import left open after a
   * failure would go on serving previews of files the author walked away from.
   *
   * Refused for an import this project does not hold, which is a dialog left
   * open across a change of project: ordinary, and said in those words.
   */
  commitImport(sessionId: string, plan: readonly ImportPlanItem[]): Promise<AssetImportResult>;
  cancelImport(sessionId: string): void;
  /**
   * The file a preview of an import names — one staged, or a companion its
   * importer read out of it — and `null` for any other: a window previews what
   * was dropped, and cannot ask for a file by spelling its path.
   */
  importFile(sessionId: string, fileId: string, relativePath: string): string | null;

  /** Every script of the project compiled into one module, as Play runs it. */
  buildScripts(): Promise<ScriptBuildResult>;
  /** In `folder`, or, left out or `''`, in `scripts/`. Answers its asset path. */
  createScript(name: string, folder?: string): Promise<string>;
  /** Writes the typings the project's scripts are checked against, which the window made from the registries it runs. */
  writeScriptTypings(text: string): Promise<void>;
  /**
   * The build profile of an id, or the active one for `null`, read from the
   * file: a build has to be reproducible from what is on disk, not from what a
   * dialog held. Refused, naming those the project has, when none is of that id.
   */
  buildProfile(id: string | null): Promise<BuildProfile>;
  /**
   * Exports a build profile into a folder, both the caller's to choose: a folder
   * on this computer has no place in a project that gets shared.
   *
   * What needs no asset is refused before `assets/` is looked at, so a wrong
   * folder does not wait for the copies a fresh checkout lacks.
   *
   * @param onProgress Told as the export goes. This call's, since it is whoever
   *   asked for the export that shows it.
   */
  exportBuild(
    profile: BuildProfile,
    outputDir: string,
    onProgress: (progress: ExportProgress) => void,
  ): Promise<ExportResult>;
  /**
   * What a device runs, from the scene a window holds in memory and this
   * project's files for the rest. Saves nothing, and is served as it is made
   * here: what changes in the project after it is the next launch's.
   */
  prepareLaunch(received: ReceivedLaunch): Promise<Launch>;
}

/** Lays a new project out on disk, in a folder of its own inside `directory`, and opens it. */
export async function createProject(host: ProjectHost, name: string, directory: string): Promise<Project> {
  const { registries } = host;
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

  return projectAt(host, projectPath);
}

/** Opens the project in a folder. Refused, with its diagnostics, when its file or one of its settings does not read. */
export async function openProject(host: ProjectHost, path: string): Promise<Project> {
  const projectPath = resolve(path);
  projectSettings(host.registries, projectPath, await readProject(projectPath));
  return projectAt(host, projectPath);
}

async function projectAt(host: ProjectHost, path: string): Promise<Project> {
  const { registries } = host;
  // Written each time a project opens, so the config tracks the editor version
  // rather than whatever shipped when the project was first created. The typings
  // it includes are the window's to write, from the registries it runs.
  await writeScriptTsconfig(path).catch(() => undefined);
  const update = updateQueue(path);
  const assets = createAssetIndex({ registries, projectPath: path, onChanged: host.onAssetsChanged });
  // In memory and nowhere else, so an import that is abandoned, or a crash with
  // one open, leaves nothing behind.
  const imports = new Map<string, ImportSession>();
  // The folders an export is writing into right now: two windows can ask for the
  // same profile's.
  const exporting = new Set<string>();

  /** The last look asked for, with the look at the assets it follows, which serves everyone who asks before it begins. */
  let look: { readonly assets: Promise<unknown>; readonly contents: Promise<ProjectContents> } | null = null;
  const contentsNow = async (): Promise<ProjectContents> => {
    const project = await readProject(path);
    projectSettings(registries, path, project);
    return { project, ...(await discoverScenes(path)) };
  };

  /** A change that makes or renames a folder, with the path that folder got. */
  const folderChanged = async (work: () => Promise<FolderChange>): Promise<AssetFolderChange> => {
    let folder = '';
    const number = await assets.change(async () => {
      const change = await work();
      folder = change.folder;
      return change;
    });
    return { number, folder };
  };

  const writeAssets = async <T>(work: () => Promise<T>): Promise<T> => {
    // One that throws has been looked at already, in its own turn.
    const result = await assets.write(work);
    await assets.rescan();
    return result;
  };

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
      if (!entry) {
        // With each file that is none, and why: a merge left half done in the
        // only scene is a project with no scenes, and the file is what to mend.
        const unread = found.refusedScenes.map((file) => formatDiagnostics(file.path, file.diagnostics));
        throw new ProjectError(['This project has no scenes.', ...unread].join('\n'));
      }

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

    rescan() {
      const looked = assets.rescan();
      if (look?.assets !== looked) look = { assets: looked, contents: looked.then(contentsNow) };
      return look.contents;
    },

    listAssets: () => assets.snapshot(),
    setAssetSettings: (assetPath, settings) =>
      assets.change(() => applyAssetSettings(registries, path, assetPath, settings)),
    moveAsset: (assetPath, folder) => assets.change(() => moveAsset(registries, path, assetPath, folder)),
    removeAsset: (assetPath) => assets.change(() => removeAsset(registries, path, assetPath)),
    createAssetFolder: (folder) => folderChanged(() => createAssetFolder(path, folder)),
    renameAssetFolder: (folder, name) => folderChanged(() => renameAssetFolder(path, folder, name)),
    removeAssetFolder: (folder) => assets.change(() => removeAssetFolder(path, folder)),
    createDocument: (kind, name, text, assetId, folder) =>
      assets.change(() => createDocument(registries, path, kind, name, text, assetId, folder)),
    saveDocument: (kind, assetPath, text) => assets.change(() => saveDocument(registries, path, kind, assetPath, text)),
    writeAssets,

    async openImport(sourcePaths, folder) {
      const { manifest } = await assets.snapshot();
      const session = await ImportSession.open(registries, path, manifest, sourcePaths, folder);
      imports.set(session.id, session);
      return session.state();
    },
    async commitImport(sessionId, plan) {
      const session = imports.get(sessionId);
      if (session === undefined) throw new AssetError('That import is no longer open.');
      try {
        const { imported, unsupported } = await assets.write(() => session.commit(plan));
        const { number } = await assets.settled();
        return { number, imported: [...imported], duplicates: [], unsupported };
      } finally {
        imports.delete(sessionId);
      }
    },
    cancelImport: (sessionId) => void imports.delete(sessionId),
    importFile: (sessionId, fileId, relativePath) =>
      imports.get(sessionId)?.resolvePreview(fileId, relativePath) ?? null,

    async buildScripts() {
      const { manifest } = await assets.rescan();
      return compileScripts(path, manifest.assets.filter(({ kind }) => kind === scriptKind.id), 'play');
    },
    createScript: (name, folder) => writeAssets(() => createScript(path, name, folder)),
    writeScriptTypings: (text) => writeScriptTypings(path, text),

    buildProfile: async (id) => buildProfileOf(projectSettings(registries, path, await readProject(path)), id),
    exportBuild: (profile, outputDir, onProgress) =>
      exportBuild(host, path, profile, outputDir, { exporting, assets: async () => (await assets.settled()).manifest }, onProgress),
    prepareLaunch: async (received) => prepareLaunch(registries, path, (await assets.settled()).manifest.assets, received),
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
