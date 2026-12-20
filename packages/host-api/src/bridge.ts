import type {
  AssetChange,
  AssetId,
  AssetImportResult,
  AssetKind,
  AssetManifest,
  AssetSettings,
  DeviceLogs,
  DeviceScreenshot,
  DeviceServerStatus,
  DeviceSettingsPatch,
  ImportPlanItem,
  ImportSessionState,
  LaunchSnapshotJson,
  LayoutPreferences,
  MaterialDef,
  OpenProject,
  PhysicsMaterialDef,
  ProjectContents,
  ProjectFile,
  ProjectSummary,
  SceneEntry,
  SceneId,
  SettingsJson,
  ShortcutPreferences,
  DecodePath,
  Decoded,
} from '@three-studio/core';
import {
  checks,
  decodeProjectFile,
  decodeRefusedFile,
  decodeSceneEntry,
  listDecoder,
  listOf,
  oneOf,
  RecordReader,
} from '@three-studio/core';

/** What a member takes and answers: a pair of types, never a value. */
export interface Call<A extends readonly unknown[], R> {
  readonly args: A;
  readonly reply: R;
}

/**
 * A table of calls, as the mapped types below read one. The tables are type
 * aliases, not interfaces, for this: an alias of an object type is assignable to
 * a record of calls, an interface is not, and a mapped type reads `C[M]['args']`
 * only of a `C` it knows to be one.
 */
export type Calls = Readonly<Record<string, Call<readonly unknown[], unknown>>>;

/** A table's calls as a window makes them: each member a function answering a promise. */
export type Invocations<C extends Calls> = { [M in keyof C]: (...args: C[M]['args']) => Promise<C[M]['reply']> };

/**
 * Contract for the Electron preload bridge.
 *
 * Its own package so the preload script, the main process and the editor UI compile
 * against exactly the same shape, and so that core — the data layer an exported game
 * ships — carries nothing about the desktop app's windows.
 *
 * The surface stays deliberately small: the renderer is sandboxed with no file
 * system access, and every method added here widens what a malicious project
 * file or user script could reach.
 */
export type Platform = 'darwin' | 'win32' | 'linux';

/**
 * Which of the two windows this renderer is.
 *
 * The launcher picks a project; the editor edits one. They are separate windows
 * rather than two views of the same one, so the role has to arrive before React
 * mounts — it comes through the preload's `process.argv`, not over IPC, because
 * a round trip would render the wrong shell for a frame.
 */
export type WindowRole = 'launcher' | 'editor';

/**
 * What a call that changed the scenes of a project hands back.
 *
 * The whole list as well as the one scene: the list is the `scenes/` directory
 * now, which a renderer cannot read, so a window learns what its own write did
 * to the project the same way it learns what another window's did.
 */
export interface SceneChange extends ProjectContents {
  /** The scene the call produced or changed. */
  scene: SceneEntry;
}

export type ProjectCalls = {
  /**
   * Opens a project in the editor window, and closes the launcher.
   *
   * The launcher does not open the project itself: the window that will edit it
   * does, once it exists. Reading a project into a renderer that is about to be
   * destroyed would be work thrown away, and would leave the main process
   * serving assets for a project nobody has open.
   */
  launch: Call<[projectPath: string], void>;
  /**
   * Native picker for a project folder. Resolves `null` when dismissed.
   *
   * Distinct from `browseAndOpen`, which also opens what it picked: the
   * launcher only needs the path, and hands it to `launch`.
   */
  browseForProject: Call<[], string | null>;
  listRecent: Call<[], ProjectSummary[]>;
  /** Native directory picker. Resolves `null` when the user cancels. */
  pickDirectory: Call<[], string | null>;
  create: Call<[input: { name: string; directory: string }], OpenProject>;
  /** @param sceneId A scene of the project, instead of its start scene; `null` for its start scene. */
  open: Call<[projectPath: string, sceneId: SceneId | null], OpenProject>;
  /**
   * Brings forward the window that shows this scene, other than this one.
   *
   * `false` when no other window shows it. Asked first by a window about to
   * switch, so that it says nothing about its unsaved work — and saves no
   * prefab — for a scene it will not show.
   */
  focusScene: Call<[sceneId: SceneId], boolean>;
  /**
   * Claims a scene for this window, which then shows it in place: no reload,
   * and no prompt from the main process, since the window asked its own.
   *
   * `false` when another window came to show the scene while this one was
   * asking and reading it: that window is brought forward, and this one stays
   * where it was. Two windows never edit one file.
   */
  switchScene: Call<[sceneId: SceneId], boolean>;
  /**
   * Opens a scene of this project in a window of its own.
   *
   * Focuses the window that already has it rather than showing one scene
   * twice: two documents over one file means whichever saves last wins.
   */
  openSceneWindow: Call<[sceneId: SceneId], void>;
  /** Native file picker scoped to project files, then opens it. */
  browseAndOpen: Call<[], OpenProject | null>;
  saveScene: Call<[input: { projectPath: string; scenePath: string; contents: string }], void>;
  /**
   * Reads a scene of the open project: for a game moving to the next one, and
   * for Revert Scene, which reads the window's own file back. Refused, in
   * words, when nothing is there.
   */
  readScene: Call<[scenePath: string], string>;

  /*
   * The five things that can be done to the scenes of a project. None of it
   * happens in the renderer, because all of it is file operations under
   * `scenes/` — and that directory is the list, so a renderer that could write
   * there could add a scene to a project it cannot read.
   *
   * Names are unique within a project and are what a script addresses, so a
   * name already taken is refused rather than made unique — see `sceneName`.
   */
  /**
   * Creates a scene: empty, given `null` — or, given `contents`, holding this window's
   * document, which is Save As.
   *
   * The file then carries the new scene's own id and name, never the ones in
   * `contents`, and this window is the one showing it from then on — noted
   * before any other window hears the scene exists. So `contents` is for a
   * window moving onto the scene it creates, and for nothing else.
   */
  createScene: Call<[name: string, contents: string | null], SceneChange>;
  /** Copies a scene under a new name, with its own document id. */
  duplicateScene: Call<[sceneId: SceneId, name: string], SceneChange>;
  /**
   * Renames a scene, which moves its file: the file name is the name.
   *
   * Rewrites no reference — those are ids — but the window showing
   * the scene has to take the new path out of the result, or its next save
   * would write the file back under the name it had.
   */
  renameScene: Call<[sceneId: SceneId, name: string], SceneChange>;
  /** Refused for the last scene: a project without one cannot be opened. */
  deleteScene: Call<[sceneId: SceneId], ProjectContents>;
  setStartScene: Call<[sceneId: SceneId], ProjectContents>;
  /** Drops a project from the recents list without touching the files. */
  forget: Call<[projectPath: string], void>;
  /** Clears the main process's notion of the open project. */
  close: Call<[], void>;
  /**
   * Writes these project settings, by id, into `project.json` and returns the
   * saved file. Each id must be a registered project setting's and each value
   * one its setting takes — else the call is rejected, naming them. A value
   * equal to its default is removed; every key not named is kept as found.
   *
   * The settings named and no others: a dialog holds a copy from the moment
   * it opened, and another window may have written the file since.
   */
  setSettings: Call<[change: SettingsJson], ProjectFile>;
};

export type ProjectApi = Invocations<ProjectCalls> & {
  /** Lets the main process warn before closing with unsaved work. */
  setDirty: (dirty: boolean) => void;
  /**
   * Fires when another window changed the project. Returns an unsubscribe.
   *
   * Every window holds a copy of the project and of its scene list, taken when
   * it opened. Without this, a scene created, renamed or deleted in one window
   * is invisible in every other one — a stale scene menu, and a title showing a
   * name nobody uses any more.
   */
  onProjectChanged: (listener: (contents: ProjectContents) => void) => () => void;
};

export type BuildCalls = {
  /**
   * Produces a build from the active profile, into the folder that profile
   * names.
   *
   * **Which** profile is not a parameter, and that is the same decision as the
   * destination: a build should be reproducible from what is on disk. The
   * Package dialog writes `active` before it asks for this, so the choice is
   * already saved by the time the export runs — passing it again would let the
   * two disagree, with the dialog's copy winning over the file's.
   */
  export: Call<[], ExportResult>;
  /**
   * Native folder picker for a profile's output folder, opened where the last
   * one was. `null` when dismissed.
   *
   * The main process remembers the folder chosen, for the open project and this
   * profile, in the editor's data and never in the project: it is a path on
   * this computer. See `BuildProfile`.
   */
  chooseOutputDir: Call<[profileId: string], string | null>;
  /** The open project's output folders on this computer, by profile id. */
  outputDirs: Call<[], Record<string, string>>;
  /**
   * Opens a finished build in the OS file browser.
   *
   * Only a folder this session has exported to: the renderer must not be able
   * to name an arbitrary path and have the main process open it.
   */
  revealOutput: Call<[outputDir: string], void>;
};

export type BuildApi = Invocations<BuildCalls> & {
  /** Phase updates while an export runs. Returns an unsubscribe. */
  onProgress: (listener: (progress: ExportProgress) => void) => () => void;
};

export interface ExportProgress {
  /** `0..1`. */
  fraction: number;
  step: string;
}

/**
 * What a build weighs, in bytes, and where the weight is.
 *
 * The first thing an author looks at after an export, and the one thing the
 * result could not answer: it counted scenes, assets and scripts, and never
 * counted bytes.
 *
 * Every file the export wrote falls in exactly one row, so the parts sum to
 * `total`. That is what makes a breakdown worth reading — a set of numbers that
 * nearly add up sends the reader looking for the rest.
 */
export interface BuildSize {
  /**
   * Every byte the export wrote, minus the list of what it wrote: that one is
   * written last and cannot appear in its own list. See `files.json`.
   */
  total: number;
  /**
   * The page, the engine bundle and the build's own manifest — what a build
   * carries whatever is in it.
   *
   * Also where anything the rows below do not claim lands, so the parts always
   * sum to the total rather than nearly summing to it.
   */
  player: number;
  scenes: number;
  /** The compiled behaviour bundle. */
  scripts: number;
  /**
   * What shipped out of `assets/`, by kind rather than by the three that
   * usually matter. Read off the importers' own directories, so a kind added
   * there arrives here with nothing to edit.
   */
  assets: Record<AssetKind, number>;
}

export interface ExportResult {
  outputDir: string;
  sceneCount: number;
  assetCount: number;
  scriptCount: number;
  size: BuildSize;
  /** Non-fatal: assets a scene references that are no longer in the project. */
  warnings: string[];
}

export type AssetCalls = {
  /** Rebuilt by scanning `assets/`; the sidecars are the source of truth. */
  list: Call<[], AssetManifest>;
  /**
   * Reads what was dropped and stages it, **without writing anything**.
   *
   * The first half of every import. Folders are walked, each file is matched to
   * an importer, hashed and checked against what the project already has, and
   * the result is held in memory until `commitImport` or `cancelImport`.
   */
  openImport: Call<[sourcePaths: readonly string[], folder: string], ImportSessionState>;
  /** Native file picker, then the same staging. */
  browseAndOpenImport: Call<[folder: string], ImportSessionState>;
  /** Copies the staged files in and writes their sidecars. Ends the session. */
  commitImport: Call<[sessionId: string, plan: readonly ImportPlanItem[]], AssetImportResult>;
  /** Drops the session. Nothing was written, so there is nothing to undo. */
  cancelImport: Call<[sessionId: string], void>;
  /** Deletes the file and its sidecar. Takes a project-relative path. */
  remove: Call<[assetPath: string], AssetChange>;
  /** Moves an asset and its sidecar; returns the new project-relative path. */
  move: Call<[assetPath: string, targetFolder: string], AssetChange>;
  /** Creates a folder under `assets/`; returns the path it actually got. */
  createFolder: Call<[folder: string], AssetChange>;
  /**
   * Renames a folder under `assets/`; returns its new path.
   *
   * Safe for references: ids live in the sidecars, which move with their files.
   */
  renameFolder: Call<[folder: string, name: string], AssetChange>;
  /** Removes a folder under `assets/`. Rejects one that is not empty. */
  removeFolder: Call<[folder: string], AssetChange>;
  updateSettings: Call<[assetPath: string, settings: AssetSettings], void>;
  /**
   * Every preset material in the project, by asset id.
   *
   * Read in one go rather than per reference: the binder builds a mesh
   * synchronously, so a material it has to await would render untextured for a
   * frame. They are a few hundred bytes each. A record, as a message is; the
   * window reads it into a Map with `idMapOf`.
   */
  readMaterials: Call<[], Record<string, MaterialDef>>;
  /** Writes a new material asset and returns its id. */
  createMaterial: Call<[name: string, material: MaterialDef], AssetId>;
  /**
   * Every prefab in the project, by asset id, each as the JSON of its document.
   * Read in one go, like materials. Text because a document holds Maps, which
   * Electron does not promise its bridge carries: the window reads each with
   * `decodePrefab`, under its key.
   */
  readPrefabs: Call<[], Record<string, string>>;
  /**
   * Writes a new prefab asset from its document's JSON under `assetId`, and
   * returns it: the id the document was made with, or — for the redo of an
   * undone creation — the one the entity already names. A prefab's JSON holds
   * no id of its own.
   */
  createPrefab: Call<[name: string, prefabJson: string, assetId: AssetId], AssetId>;
  /** Overwrites an existing material asset, by project-relative path. */
  saveMaterial: Call<[assetPath: string, material: MaterialDef], void>;
  /** Every physics material in the project, by asset id. Read in one go, like materials. */
  readPhysicsMaterials: Call<[], Record<string, PhysicsMaterialDef>>;
  /** Writes a new physics material asset and returns its id. */
  createPhysicsMaterial: Call<[name: string, material: PhysicsMaterialDef], AssetId>;
  /** Overwrites an existing physics material asset, by project-relative path. */
  savePhysicsMaterial: Call<[assetPath: string, material: PhysicsMaterialDef], void>;
  /** Overwrites an existing prefab asset, by project-relative path, with its document's JSON, read under its asset id. */
  savePrefab: Call<[assetPath: string, prefabJson: string, assetId: AssetId], void>;
  /**
   * Opens the containing folder in the OS file browser, the file selected.
   *
   * Takes a project-relative path — an asset's or a scene's — and is refused,
   * in words, when nothing is there: the file manager itself says nothing
   * either way.
   */
  revealInFileManager: Call<[assetPath: string], void>;
};

export type AssetApi = Invocations<AssetCalls> & {
  /**
   * Absolute path of a dropped `File`.
   *
   * `File.path` was removed from Electron's renderer; this is the supported
   * replacement and the only way an OS drag-and-drop can name a real file.
   */
  pathForFile: (file: File) => string;
};

export interface ScriptBuildResult {
  /** ES module source, imported by the renderer as a blob. */
  code: string;
  errors: string[];
  warnings: string[];
  scriptCount: number;
}

export type ScriptCalls = {
  /** Compiles every script in the project into one module. */
  build: Call<[], ScriptBuildResult>;
  /** Creates a script file from a template and returns its asset path. */
  create: Call<[name: string], string>;
  /**
   * Writes the scripts' typings into the open project, as the window generated
   * them: from the registries it runs, which know what each module gives
   * scripts. The main process activates core alone, and cannot.
   */
  writeTypings: Call<[text: string], void>;
};

export type ScriptApi = Invocations<ScriptCalls>;

export type PreferenceCalls = {
  /** Window layouts, stored in the app's data directory. */
  loadLayouts: Call<[], LayoutPreferences>;
  saveLayouts: Call<[preferences: LayoutPreferences], void>;
  /** Remapped key bindings, stored beside the layouts. */
  loadShortcuts: Call<[], ShortcutPreferences>;
  saveShortcuts: Call<[preferences: ShortcutPreferences], void>;
};

export type PreferencesApi = Invocations<PreferenceCalls>;

/**
 * Three Studio's own settings, held by the main process: a window reads them
 * with its own registries, and changes them through it, so that every window
 * holds one person's settings alike.
 */
export type SettingsCalls = {
  /** The overrides `settings.json` holds, by id. */
  application: Call<[], SettingsJson>;
  /**
   * Writes these application settings, by id, and answers the file's settings.
   * Each id must be a registered application setting's and each value one it
   * takes — else the call is rejected, naming them. A value equal to its
   * default is removed; every key not named is kept as found.
   */
  setApplication: Call<[change: SettingsJson], SettingsJson>;
};

export type SettingsApi = Invocations<SettingsCalls> & {
  /** Each change, from any window, as the file now holds them. Returns an unsubscribe. */
  onChanged: (listener: (json: SettingsJson) => void) => () => void;
  /**
   * A file of Three Studio's own data the main process did not read — of
   * another version, or holding what it cannot decode —, once a run: its
   * defaults stand. Returns an unsubscribe.
   */
  onAppDataRefused: (listener: (notice: AppDataNotice) => void) => () => void;
};

/** A file of Three Studio's own data not read, as every window is told. */
export interface AppDataNotice {
  /** Its name in the data directory: `layouts.json`. */
  readonly file: string;
  /** Its path, then each fault: what the Console shows. */
  readonly message: string;
}

/**
 * The device server: a phone on the same network runs what is on screen.
 *
 * Every member but the screenshot's answers with the whole status, which is
 * small, so a window never has to piece one together. Nothing here lets the
 * renderer read a file or open a connection: it asks the main process to
 * serve, and what is served is decided there. A screenshot is written where
 * the person says, in a dialog the main process shows.
 */
export type DeviceCalls = {
  status: Call<[], DeviceServerStatus>;
  /** Listens, on the kept port or the next free one above it. */
  start: Call<[], DeviceServerStatus>;
  /** Closes the server and every connection, and forgets the launch and every device, each told first. */
  stop: Call<[], DeviceServerStatus>;
  /**
   * Serves what is on screen: the snapshot Play would run, unsaved edits
   * included, and restarts every connected device on it. Starts the server
   * when it is stopped, once the launch is ready, so scripts that do not
   * compile refuse it and leave the server as it was.
   *
   * Resolves the status in which this launch is current, or `null` when a
   * newer launch — from any window — or a stop dropped it while it was
   * prepared. That is how a window knows whether the devices run its launch,
   * which a status of the moment cannot say.
   */
  launch: Call<[snapshot: LaunchSnapshotJson], DeviceServerStatus | null>;
  /**
   * Writes what the renderer may change — the port, the address a link is made
   * of, the transport, live reload — and moves a running server onto a new
   * port, or under the other transport.
   */
  saveSettings: Call<[patch: DeviceSettingsPatch], DeviceServerStatus>;
  /**
   * Moves a server that slid back onto the kept port. When another Three
   * Studio holds it, the main process asks in a native dialog before quitting
   * it: no process id crosses the bridge, so a script calling this gets the
   * dialog, never a kill.
   */
  reclaimPort: Call<[], DeviceServerStatus>;
  /**
   * A new link: a new token, made and written in the main process. A running
   * server answers it at once, and no longer the old one — every link a device
   * saved stops working.
   */
  regenerateToken: Call<[], DeviceServerStatus>;
  /**
   * Restarts one device on the current launch, as Launch restarts them all —
   * without taking a new snapshot. Refused before anything is launched, and
   * for a device with no stream to be told on.
   */
  restart: Call<[device: string], DeviceServerStatus>;
  /**
   * Takes the next frame a device running the current launch draws, then asks
   * the person where to save it, in a native Save dialog, and saves it there.
   * Resolves what was written once it is, or `null` when the person cancelled
   * the dialog. Refused for a device that is not running the game, and when
   * no frame comes back in time.
   */
  screenshot: Call<[device: string], DeviceScreenshot | null>;
  /** Shows a screenshot in the file manager: only one this session saved. */
  revealScreenshot: Call<[path: string], void>;
};

export type DevicesApi = Invocations<DeviceCalls> & {
  /** Every new status of the server, in order. Returns an unsubscribe. */
  onChanged: (listener: (status: DeviceServerStatus) => void) => () => void;
  /**
   * Each batch of lines a device's page logged, as it arrives, with the
   * device's name and browser. Every editor window hears every device.
   * Returns an unsubscribe.
   */
  onLog: (listener: (logs: DeviceLogs) => void) => () => void;
};

/**
 * What a window is, read from what it was handed when it was made: through argv
 * and the URL, never over IPC — see `WindowRole`.
 */
export interface WindowIdentity {
  readonly platform: Platform;
  /** Which window this is. Known before the first render; see `WindowRole`. */
  readonly windowRole: WindowRole;
  /** The project this window edits. Always null in the launcher. */
  readonly projectPath: string | null;
  /**
   * Id of the scene this window opens on, from the URL rather than from argv.
   *
   * Null falls back to the project's start scene. It is in the URL because
   * `reload()` replays argv verbatim, and the scene is the one thing about an
   * editor window that changes. An id rather than a path so that
   * renaming a scene cannot invalidate an open window.
   */
  readonly sceneId: SceneId | null;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
  /**
   * The smoke harness drives this window.
   *
   * The editor then exposes its stores, its viewport and its dock on `window`
   * in a production build too, which is the only way to measure a production
   * build: without them neither draw calls, GPU memory nor Play can be read.
   * Fixed for the window's life, so it travels in argv like the role.
   */
  readonly smoke: boolean;
}

export interface StudioBridge extends WindowIdentity {
  readonly project: ProjectApi;
  readonly assets: AssetApi;
  readonly scripts: ScriptApi;
  readonly build: BuildApi;
  readonly preferences: PreferencesApi;
  readonly settings: SettingsApi;
  readonly devices: DevicesApi;
}

/** Every call a window may make of its host, by group: the contract the channels, the client and the handlers derive from. */
export type HostCalls = {
  project: ProjectCalls;
  assets: AssetCalls;
  scripts: ScriptCalls;
  build: BuildCalls;
  preferences: PreferenceCalls;
  settings: SettingsCalls;
  devices: DeviceCalls;
};

// ------------------------------------------------------------- the bridge's own payloads

const isPlatformName = oneOf(['darwin', 'win32', 'linux']);

/** The platform Node names, checked: the preload reads `process.platform`, which names more than three. */
export function isPlatform(value: unknown): value is Platform {
  return isPlatformName.is(value);
}

const decodeSceneEntries = listDecoder(decodeSceneEntry);
const decodeRefusedFiles = listDecoder(decodeRefusedFile);

/** What a call that changed the scenes answers: the project's contents, and the one scene. */
export function decodeSceneChange(value: unknown, path: DecodePath = []): Decoded<SceneChange> {
  const change = new RecordReader(value, path);
  const project = change.decode('project', decodeProjectFile);
  const scenes = change.decode('scenes', decodeSceneEntries) ?? [];
  const refusedScenes = change.decode('refusedScenes', decodeRefusedFiles) ?? [];
  const scene = change.decode('scene', decodeSceneEntry);
  if (project === undefined || scene === undefined) return change.refused();
  return change.done({ project, scenes, refusedScenes, scene });
}

export function decodeAppDataNotice(value: unknown, path: DecodePath = []): Decoded<AppDataNotice> {
  const notice = new RecordReader(value, path);
  return notice.done({ file: notice.read('file', checks.string), message: notice.read('message', checks.string) });
}

/** A phase of an export, as the window's progress bar reads it. */
export function decodeExportProgress(value: unknown, path: DecodePath = []): Decoded<ExportProgress> {
  const progress = new RecordReader(value, path);
  return progress.done({
    fraction: progress.read('fraction', checks.number),
    step: progress.read('step', checks.string),
  });
}

function readBuildSize(size: RecordReader): BuildSize {
  const assets = size.record('assets');
  return {
    total: size.read('total', checks.number),
    player: size.read('player', checks.number),
    scenes: size.read('scenes', checks.number),
    scripts: size.read('scripts', checks.number),
    // Every kind, as the export counts them: a kind left out is a row the
    // report would show as nothing.
    assets: {
      model: assets.read('model', checks.number),
      texture: assets.read('texture', checks.number),
      material: assets.read('material', checks.number),
      physicsMaterial: assets.read('physicsMaterial', checks.number),
      prefab: assets.read('prefab', checks.number),
      shader: assets.read('shader', checks.number),
      audio: assets.read('audio', checks.number),
      script: assets.read('script', checks.number),
    },
  };
}

/** What an export wrote, and what it weighs. */
export function decodeExportResult(value: unknown, path: DecodePath = []): Decoded<ExportResult> {
  const result = new RecordReader(value, path);
  return result.done({
    outputDir: result.read('outputDir', checks.string),
    sceneCount: result.read('sceneCount', checks.number),
    assetCount: result.read('assetCount', checks.number),
    scriptCount: result.read('scriptCount', checks.number),
    size: readBuildSize(result.record('size')),
    warnings: result.read('warnings', listOf(checks.string)),
  });
}

/** The scripts compiled into one module, with what the compiler said. */
export function decodeScriptBuildResult(value: unknown, path: DecodePath = []): Decoded<ScriptBuildResult> {
  const result = new RecordReader(value, path);
  return result.done({
    code: result.read('code', checks.string),
    errors: result.read('errors', listOf(checks.string)),
    warnings: result.read('warnings', listOf(checks.string)),
    scriptCount: result.read('scriptCount', checks.number),
  });
}
