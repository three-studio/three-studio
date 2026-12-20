import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  PROJECT_FILE_NAME,
  assetKindInfo,
  type AssetId,
  type AssetImportResult,
  type AssetManifest,
  type AssetSettings,
  type ImportPlanItem,
  type ImportSessionState,
  type MaterialDef,
  type PhysicsMaterialDef,
  type ProjectContents,
  type ProjectFile,
  type SettingsJson,
  type AssetChange,
  type CoreRegistries,
  type LayoutPreferences,
  type ShortcutPreferences,
  type DeviceScreenshot,
  type DeviceServerStatus,
  type DeviceSettingsPatch,
  type LaunchSnapshotJson,
  type OpenProject,
  type PortHolder,
  type ProjectSummary,
  type SceneId,
  decodePrefab,
  receiveLaunch,
  unwrap,
  writeSettings,
  type PrefabDoc,
} from '@three-studio/core';
import {
  EVENTS,
  hearEvent,
  sendEvent,
  serveChannels,
  type BridgeHandlers,
  type ExportResult,
  type SceneChange,
  type ScriptBuildResult,
} from '@three-studio/host-api';
import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import {
  createMaterialAsset,
  createPhysicsMaterialAsset,
  createPrefabAsset,
  readMaterialAssets,
  readPhysicsMaterialAssets,
  readPrefabTexts,
  saveMaterialAsset,
  savePhysicsMaterialAsset,
  savePrefabAsset,
} from './assetLibraries';
import {
  createAssetFolder,
  moveAsset,
  removeAsset,
  removeAssetFolder,
  renameAssetFolder,
} from './assetMutations';
import { scanAssets, updateAssetSettings } from './assetScan';
import type { DeviceServer } from './devices/DeviceServer';
import { importSessions } from './import/ImportSession';
import { MissingFileError, isNotFound, resolveInside } from './paths';
import type { AppData } from './appData';
import type { AppSettings } from './appSettings';
import {
  LAYOUTS_FILE,
  loadShortcutPreferences,
  saveLayoutPreferences,
  saveShortcutPreferences,
} from './preferences';
import { exportBuild, requireBuildProfile } from './build/exportBuild';
import { readOutputFolders, rememberOutputFolder } from './build/outputFoldersFile';
import {
  createProject,
  discoverScenes,
  openProject,
  projectSettings,
  readProject,
  readSceneFile,
  saveScene,
  updateProject,
} from './project';
import { createScene, deleteScene, duplicateScene, renameScene, setStartScene } from './scenes';
import { buildScripts, createScript, writeScriptTypings } from './scripts';
import { forget, listRecent, remember } from './recentProjects';
import {
  adoptProject,
  currentProject,
  noteExport,
  noteScreenshot,
  releaseProject,
  requireProject,
  setDirty,
  wasExported,
  wasScreenshot,
} from './session';

/**
 * Remembers which project a window just opened, and hands it straight back:
 * in the session, and at the top of the launcher's recents.
 *
 * Every path the renderer names is proved to be inside the open project, so
 * something has to know which that is. It is `session.ts` — the protocol
 * handler needs the same fact, and it used to hold a copy of its own.
 */
async function adopt(deps: IpcDeps, opened: OpenProject): Promise<OpenProject> {
  adoptProject(opened.summary.path);
  await remember(deps.appData, opened.summary);
  return opened;
}

/**
 * A prefab a window sent, decoded with the registries under the asset id it
 * names — an id its channel checked: a script can call the bridge with one that
 * is none, and the prefab would be filed under it.
 */
function prefabFromWindow(deps: IpcDeps, prefabJson: string, assetId: AssetId): PrefabDoc {
  return unwrap(decodePrefab(deps.registries, prefabJson, assetId), 'Prefab');
}

/**
 * Every capability the renderer has. Handlers are the trust boundary: the
 * renderer is sandboxed and cannot touch the file system on its own, so
 * anything reachable from the page has to be justified here.
 */
/**
 * What the handlers need from outside themselves: the window layer, the device
 * server, and the registries the process activated.
 *
 * Injected rather than imported. The cycle this used to avoid is gone —
 * `windows.ts` read `isDirty` from here, and now reads it from `session.ts` —
 * but the seam is worth more than the cycle was: what a window does when a
 * scene changes under it is a policy of its own, and the handlers are supposed
 * to ask for it rather than contain it. The device server is one per process,
 * made where the app starts, so a test can hand in one listening on loopback.
 */
export interface IpcDeps {
  openEditor: (projectPath: string) => void;
  /** Brings forward the window showing a scene, other than the asker; `false` when there is none. */
  focusScene: (from: Electron.WebContents, sceneId: SceneId) => boolean;
  /**
   * Claims a scene for the asking window, which shows it in place.
   *
   * `false` when another window shows it, brought forward instead. The window
   * is passed because with several open there is no such thing as "the editor".
   */
  switchScene: (from: Electron.WebContents, sceneId: SceneId) => boolean;
  /** Opens a scene of the same project in a window of its own. */
  openSceneWindow: (sceneId: SceneId) => void;
  /** Records which scene a window's renderer settled on, and after a Save As. */
  noteScene: (from: Electron.WebContents, sceneId: SceneId) => void;
  /** True when a scene is open in a window other than the one asking. */
  isSceneOpenElsewhere: (from: Electron.WebContents, sceneId: SceneId) => boolean;
  /** Every component type the handlers decode a scene, a prefab or a launch through. */
  registries: CoreRegistries;
  /** Every editor window, for broadcasting a project that has changed. */
  editorWindows: () => readonly BrowserWindow[];
  devices: DeviceServer;
  /** Three Studio's own files: the layouts, the recents, the output folders. */
  appData: AppData;
  appSettings: AppSettings;
}

/**
 * Asks, in a native dialog, before another Three Studio is quit to free a port.
 *
 * In the main process, and asynchronous: the renderer cannot answer it for
 * itself, so a script calling the bridge gets this dialog and never a kill,
 * and the server goes on answering phones while it is open.
 */
async function confirmQuit(
  sender: Electron.WebContents,
  holder: PortHolder,
  port: number,
): Promise<boolean> {
  // Quitting a process is not undone, and a headless check has nobody to ask.
  if (process.env['STUDIO_SMOKE']) return false;
  const window = BrowserWindow.fromWebContents(sender);
  const program = holder.program === null ? '' : `: ${holder.program}`;
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: ['Cancel', 'Quit It'],
    defaultId: 0,
    cancelId: 0,
    message: 'Quit the other Three Studio?',
    detail:
      `It holds port ${port} (process ${holder.pid}${program}). Quitting it closes its windows, ` +
      'and whatever it has not saved is lost.',
  };
  const { response } = await (window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options));
  return response === 1;
}

/**
 * Where a device's screenshot goes, asked in a native Save dialog on the
 * window that asked for it: the path chosen, or `null` when cancelled.
 *
 * Under the smoke harness, no dialog: the path offered, so that a run saves
 * into its scratch copy of a project. `confirmQuit` answers no there because
 * it would quit a process; this one only writes a file into that copy.
 */
async function chooseScreenshotPath(
  sender: Electron.WebContents,
  defaultPath: string,
): Promise<string | null> {
  if (process.env['STUDIO_SMOKE']) return defaultPath;
  const window = BrowserWindow.fromWebContents(sender);
  const options: Electron.SaveDialogOptions = {
    title: 'Save Screenshot',
    defaultPath,
    filters: [{ name: 'PNG Image', extensions: ['png'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  };
  const { canceled, filePath } = await (window
    ? dialog.showSaveDialog(window, options)
    : dialog.showSaveDialog(options));
  return canceled || filePath === '' ? null : filePath;
}

export function registerIpcHandlers(deps: IpcDeps): void {
  /**
   * Tells the other windows that the project file has moved on.
   *
   * They each hold a copy, taken when they opened. Without this, a scene
   * created, renamed or deleted in one window is invisible in every other one:
   * a stale scene menu, a title showing a name nobody uses any more, and a
   * start-scene radio on a choice that has been replaced. The window that asked
   * already has the answer as the call's return value.
   */
  const announce = <T>(
    contents: ProjectContents,
    from: Electron.WebContents,
    result: T,
  ): T => {
    let told = 0;
    for (const win of deps.editorWindows()) {
      if (win.webContents.id !== from.id && !win.isDestroyed()) {
        // The scene list as well as the file: it is the `scenes/` directory
        // now, and a renderer cannot read one. Without it a scene created in
        // this window would be missing from every other window's menu until
        // that window was reloaded.
        sendEvent(win.webContents, EVENTS.projectChanged, contents);
        told += 1;
      }
    }
    if (told > 0 && !app.isPackaged) console.log(`[windows] project change sent to ${told}`);
    return result;
  };

  ipcMain.on(
    EVENTS.setDirty.name,
    hearEvent(EVENTS.setDirty, (event: IpcMainEvent, dirty) => setDirty(event.sender.id, dirty)),
  );

  /*
   * Every handler, in one table, and the table is the check.
   *
   * `BridgeHandlers` is derived from `StudioBridge`: leave a member out and
   * this does not compile, and add one to an API in `core` and this does not
   * compile until it has an answer here. Before, forty-four `ipcMain.handle`
   * calls each named their channel as a string and re-annotated their own
   * arguments; a typo was `No handler registered` at run time, and a member
   * with no handler at all was nothing anyone could be told about.
   *
   * The event comes first, as it does for `ipcMain.handle`, because a handler
   * often has to know which window asked — which one to reload onto another
   * scene, which one to parent a dialog to.
   */
  const handlers: BridgeHandlers<IpcMainInvokeEvent> = {
  project: {
    launch: (_event, projectPath: string): void => {
      deps.openEditor(projectPath);
    },

    browseForProject: async (event): Promise<string | null> => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = {
        title: 'Open Project',
        properties: ['openFile'],
        filters: [{ name: 'Three Studio Project', extensions: ['json'] }],
      };
      const result = await (window
        ? dialog.showOpenDialog(window, options)
        : dialog.showOpenDialog(options));

      const picked = result.canceled ? undefined : result.filePaths[0];
      if (picked === undefined) return null;
      // The picker selects project.json; the project is the directory holding it.
      return picked.endsWith(PROJECT_FILE_NAME) ? dirname(picked) : picked;
    },


    listRecent: (): Promise<ProjectSummary[]> => listRecent(deps.appData),

    forget: (_event, projectPath: string): Promise<void> => {
      return forget(deps.appData, projectPath);
    },

    pickDirectory: async (event): Promise<string | null> => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const result = await (window
        ? dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })
        : dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }));
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },

    create: async (_event, input: { name: string; directory: string }): Promise<OpenProject> => {
      return adopt(deps, await createProject(deps.registries, input.name, input.directory));
    },

    open: async (event, projectPath: string, sceneId: SceneId | null): Promise<OpenProject> => {
      const opened = await adopt(deps, await openProject(deps.registries, projectPath, sceneId ?? undefined));
      // A window opened without a scene id lands on the start scene, and this
      // is where the main process learns which that was — see `noteScene`.
      deps.noteScene(event.sender, opened.sceneId);
      return opened;
    },

    close: () => {
      // Any import still open belongs to a project that is not open any more, and
      // its staged sources were checked against a manifest nobody can reach.
      const projectPath = currentProject();
      if (projectPath !== null) importSessions.closeProject(projectPath);
      releaseProject();
    },

    browseAndOpen: async (event): Promise<OpenProject | null> => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = {
        title: 'Open Project',
        properties: ['openFile'],
        filters: [{ name: 'Three Studio Project', extensions: ['json'] }],
      };
      const result = await (window
        ? dialog.showOpenDialog(window, options)
        : dialog.showOpenDialog(options));

      const picked = result.canceled ? undefined : result.filePaths[0];
      if (picked === undefined) return null;
      // The picker selects project.json; the project is the directory holding it.
      return adopt(deps, await openProject(deps.registries, picked.endsWith(PROJECT_FILE_NAME) ? dirname(picked) : picked));
    },

    saveScene: (
      _event,
      input: { projectPath: string; scenePath: string; contents: string },
    ): Promise<void> => {
      return saveScene(input.projectPath, input.scenePath, input.contents);
    },

  // Reading a scene other than the open one is what a running game does when
  // it moves to the next level. Guarded like everything else: the renderer
  // names a path, and `readSceneFile` proves it stayed inside the project.
    readScene: (_event, scenePath: string): Promise<string> => {
      return readSceneFile(requireProject(), scenePath);
    },

  /*
   * A window changes scene itself, in place, having asked about its own unsaved
   * work. What it cannot do itself is know which scenes the other windows show:
   * it asks first whether another one does, and claims the scene last, when the
   * main notes it there — or refuses, if another window came to show it since.
   */
    focusScene: (event, sceneId: SceneId): boolean => {
      return deps.focusScene(event.sender, sceneId);
    },

    switchScene: (event, sceneId: SceneId): boolean => {
      return deps.switchScene(event.sender, sceneId);
    },

    openSceneWindow: (_event, sceneId: SceneId): void => {
      deps.openSceneWindow(sceneId);
    },

  /*
   * The scenes of the project. Only the last two write `project.json` at all
   * now: what scenes a project has is what is under `scenes/`, so creating,
   * duplicating and renaming one are writes to that directory and nothing else.
   * They are still here rather than in the renderer because the renderer has no
   * file system — and because a window that could write there could add a scene
   * to a project it cannot read.
   */
    createScene: async (event, name: string, contents: string | null): Promise<SceneChange> => {
      const change = await createScene(deps.registries, requireProject(), name, contents ?? undefined);
      // A Save As: the asking window goes on editing this document under the
      // new id. Noted before `announce`, with nothing awaited in between, so no
      // other window hears of the scene while the table says nobody shows it —
      // it would open it a second time. A new scene is not noted: its window
      // switches to it next, `switchScene` notes that, and a Cancel at the
      // window's prompt leaves it where it was.
      if (contents !== null) deps.noteScene(event.sender, change.scene.id);
      return announce(change, event.sender, change);
    },

    duplicateScene: async (event, sceneId: SceneId, name: string): Promise<SceneChange> => {
      const change = await duplicateScene(deps.registries, requireProject(), sceneId, name);
      return announce(change, event.sender, change);
    },

    renameScene: async (event, sceneId: SceneId, name: string): Promise<SceneChange> => {
      const change = await renameScene(requireProject(), sceneId, name);
      return announce(change, event.sender, change);
    },

    deleteScene: async (event, sceneId: SceneId): Promise<ProjectContents> => {
      // Refused rather than left to go wrong later: the file would go, the other
      // window would stay open on it, and its next save would write back a scene
      // the project no longer lists.
      if (deps.isSceneOpenElsewhere(event.sender, sceneId)) {
        throw new Error('That scene is open in another window. Close that window first.');
      }
      const contents = await deleteScene(requireProject(), sceneId);
      return announce(contents, event.sender, contents);
    },

    setStartScene: async (event, sceneId: SceneId): Promise<ProjectContents> => {
      const contents = await setStartScene(requireProject(), sceneId);
      return announce(contents, event.sender, contents);
    },

    setSettings: async (event, change: SettingsJson): Promise<ProjectFile> => {
      const projectPath = requireProject();
      // Re-read inside the write rather than trusting the renderer's copy: the
      // file may have moved on since the dialog opened, and another window may
      // be setting the start scene at this very moment. `updateProject` is what
      // makes the read and the write one step. Each value is decoded by its
      // registered setting here, where the registries are: the channel only
      // knows it is JSON.
      const updated = await updateProject(projectPath, (project) => ({
        ...project,
        settings: unwrap(writeSettings(deps.registries, 'project', project.settings, change), 'Project settings'),
      }));
      // Settings cannot change which scenes exist, but the broadcast carries
      // the whole of what a window holds, so the list has to come along or the
      // other windows would adopt an empty one.
      return announce({ project: updated, ...(await discoverScenes(projectPath)) }, event.sender, updated);
    },
  },
  assets: {
    list: (): Promise<AssetManifest> => scanAssets(deps.registries, requireProject()),

    openImport: (_event, sourcePaths: readonly string[], folder: string): Promise<ImportSessionState> => {
      return importSessions.start(deps.registries, requireProject(), sourcePaths, folder);
    },

    browseAndOpenImport: async (event, folder: string): Promise<ImportSessionState> => {
      const projectPath = requireProject();
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = {
        title: 'Import Assets',
        // Folders too: dropping one onto the panel already works, and a picker
        // that refused what a drop accepts would be the odd one out.
        properties: ['openFile', 'multiSelections', 'openDirectory'],
        filters: [...assetKindInfo(deps.registries)].map(([kind, info]) => ({
          name: `${kind[0]?.toUpperCase()}${kind.slice(1)}s`,
          extensions: [...info.extensions],
        })),
      };
      const result = await (window
        ? dialog.showOpenDialog(window, options)
        : dialog.showOpenDialog(options));

      if (result.canceled || result.filePaths.length === 0) {
        return { sessionId: '', files: [], folder };
      }
      return importSessions.start(deps.registries, projectPath, result.filePaths, folder);
    },

    commitImport: (
      _event,
      sessionId: string,
      plan: readonly ImportPlanItem[],
    ): Promise<AssetImportResult> => {
      return importSessions.commit(sessionId, plan);
    },

    cancelImport: (_event, sessionId: string): void => {
      importSessions.close(sessionId);
    },

    remove: (_event, assetPath: string): Promise<AssetChange> => {
      return removeAsset(deps.registries, requireProject(), assetPath);
    },

    move: (_event, assetPath: string, targetFolder: string): Promise<AssetChange> => {
      return moveAsset(deps.registries, requireProject(), assetPath, targetFolder);
    },

    createFolder: (_event, folder: string): Promise<AssetChange> => {
      return createAssetFolder(requireProject(), folder);
    },

    renameFolder: (_event, folder: string, name: string): Promise<AssetChange> => {
      return renameAssetFolder(requireProject(), folder, name);
    },

    removeFolder: (_event, folder: string): Promise<AssetChange> => {
      return removeAssetFolder(requireProject(), folder);
    },

    updateSettings: (_event, assetPath: string, settings: AssetSettings): Promise<void> => {
      // Conformed inside, where the sidecar's kind is known; see there.
      return updateAssetSettings(deps.registries, requireProject(), assetPath, settings);
    },

    readMaterials: async (): Promise<Record<string, MaterialDef>> =>
      Object.fromEntries(await readMaterialAssets(deps.registries, requireProject())),

    createMaterial: (_event, name: string, material: MaterialDef): Promise<AssetId> => {
      return createMaterialAsset(deps.registries, requireProject(), name, material);
    },

    readPrefabs: async (): Promise<Record<string, string>> => {
      // Each file as it is: the window decodes it, and names the ones it refuses.
      const texts = await readPrefabTexts(deps.registries, requireProject());
      return Object.fromEntries([...texts].map(([id, { text }]) => [id, text]));
    },

    createPrefab: (_event, name: string, prefabJson: string, assetId: AssetId): Promise<AssetId> => {
      // Decoded as a file, with the registries: a prefab has been read off the
      // disk, possibly written by a build that knew a component type this one
      // does not, and reading it as a file is what keeps such a type as found
      // instead of inventing a shape for it.
      return createPrefabAsset(deps.registries, requireProject(), name, prefabFromWindow(deps, prefabJson, assetId));
    },

    saveMaterial: (_event, assetPath: string, material: MaterialDef): Promise<void> => {
      return saveMaterialAsset(deps.registries, requireProject(), assetPath, material);
    },

    savePrefab: (_event, assetPath: string, prefabJson: string, assetId: AssetId): Promise<void> => {
      return savePrefabAsset(deps.registries, requireProject(), assetPath, prefabFromWindow(deps, prefabJson, assetId));
    },

    readPhysicsMaterials: async (): Promise<Record<string, PhysicsMaterialDef>> =>
      Object.fromEntries(await readPhysicsMaterialAssets(deps.registries, requireProject())),

    createPhysicsMaterial: (_event, name: string, material: PhysicsMaterialDef): Promise<AssetId> =>
      createPhysicsMaterialAsset(deps.registries, requireProject(), name, material),

    savePhysicsMaterial: (_event, path: string, material: PhysicsMaterialDef): Promise<void> =>
      savePhysicsMaterialAsset(deps.registries, requireProject(), path, material),

    revealInFileManager: async (_event, assetPath: string): Promise<void> => {
      // `showItemInFolder` takes an absolute path, so the guard still applies.
      const target = resolveInside(requireProject(), assetPath);
      // Looked for first, because Electron answers nothing either way: a path
      // with nothing at it — a file moved away in the Finder — opened nothing
      // and said nothing, and the person clicked again.
      try {
        await stat(target);
      } catch (cause) {
        throw isNotFound(cause) ? new MissingFileError(assetPath) : cause;
      }
      shell.showItemInFolder(target);
    },
  },
  scripts: {
    build: (): Promise<ScriptBuildResult> => buildScripts(deps.registries, requireProject()),

    create: (_event, name: string): Promise<string> => {
      return createScript(requireProject(), name);
    },

    // Text, checked by its channel, and written to one file of the open
    // project: what the window generated, or whatever a script made up.
    writeTypings: (_event, text: string): Promise<void> => writeScriptTypings(requireProject(), text),
  },
  build: {
    export: async (event): Promise<ExportResult> => {
      const projectPath = requireProject();
      // Re-read rather than trusting what the dialog held: the dialog saved the
      // active profile before asking, and the file is what a build has to be
      // reproducible from.
      const project = await readProject(projectPath);
      const { profile, outputDir } = requireBuildProfile(
        projectSettings(deps.registries, projectPath, project),
        await readOutputFolders(deps.appData, projectPath),
      );

      // Packaged, the player sits in the app's resources; in development it is
      // the workspace build, found by walking up from the app path.
      const result = await exportBuild(
        deps.registries,
        projectPath,
        profile,
        outputDir,
        [process.resourcesPath, app.getAppPath()],
        (progress) => {
          // `isDestroyed` because an export outlives a window that is closed
          // mid-run, and sending to a dead frame throws.
          if (!event.sender.isDestroyed()) sendEvent(event.sender, EVENTS.buildProgress, progress);
        },
      );
      noteExport(outputDir);
      return result;
    },

    chooseOutputDir: async (_event, profileId: string): Promise<string | null> => {
      // The id is the one thing the renderer says here, and it only names an
      // entry: the folder is the picker's answer, never a path the renderer sent.
      const projectPath = requireProject();
      const remembered = (await readOutputFolders(deps.appData, projectPath))[profileId];
      const picked = await dialog.showOpenDialog({
        title: 'Build output folder',
        properties: ['openDirectory', 'createDirectory'],
        // Left out, not `undefined`, with nowhere to start in: Electron's type
        // takes no `undefined` there, and reads a missing key as it always has.
        ...(remembered === undefined ? {} : { defaultPath: remembered }),
        buttonLabel: 'Choose',
      });
      const chosen = picked.canceled ? null : (picked.filePaths[0] ?? null);
      if (chosen !== null && chosen !== remembered) {
        await rememberOutputFolder(deps.appData, projectPath, profileId, chosen);
      }
      return chosen;
    },

    outputDirs: (): Promise<Record<string, string>> =>
      readOutputFolders(deps.appData, requireProject()),

    revealOutput: (_event, outputDir: string): void => {
      if (!wasExported(outputDir)) {
        throw new Error('That folder was not produced by this session.');
      }
      shell.openPath(outputDir).catch(() => undefined);
    },
  },
  preferences: {
    loadLayouts: (): Promise<LayoutPreferences> => deps.appData.read(LAYOUTS_FILE),

    saveLayouts: (_event, preferences: LayoutPreferences): Promise<void> =>
      saveLayoutPreferences(deps.appData, preferences),

    loadShortcuts: (): Promise<ShortcutPreferences> => loadShortcutPreferences(),

    saveShortcuts: (_event, preferences: ShortcutPreferences): Promise<void> =>
      saveShortcutPreferences(preferences),
  },
  settings: {
    application: (): Promise<SettingsJson> => deps.appSettings.json(),
    setApplication: (_event, change: SettingsJson): Promise<SettingsJson> => deps.appSettings.set(change),
  },
  devices: {
    status: (): Promise<DeviceServerStatus> => deps.devices.status(),

    start: (): Promise<DeviceServerStatus> => deps.devices.start(),

    stop: (): Promise<DeviceServerStatus> => deps.devices.stop(),

    launch: (_event, snapshot: LaunchSnapshotJson): Promise<DeviceServerStatus | null> =>
      // Decoded by its channel, where it arrives: it is whatever the renderer
      // sent, and it becomes the files a phone downloads. Its documents are
      // decoded here, with the registries. See `receiveLaunch`.
      deps.devices.launch(requireProject(), receiveLaunch(deps.registries, snapshot)),

    saveSettings: (_event, patch: DeviceSettingsPatch): Promise<DeviceServerStatus> =>
      // Never the token, which is no field of a patch: a script that chose it
      // would hold a link it knows.
      deps.devices.saveSettings(patch),

    reclaimPort: (event): Promise<DeviceServerStatus> =>
      deps.devices.reclaimPort((holder, port) => confirmQuit(event.sender, holder, port)),

    // It takes nothing, and the token is made here.
    regenerateToken: (): Promise<DeviceServerStatus> => deps.devices.regenerateToken(),

    // The id goes into the trace and is matched against the link's: its
    // channel lets only what a device could have been given get that far.
    restart: (_event, device: string): Promise<DeviceServerStatus> => deps.devices.restart(device),

    screenshot: async (event, device: string): Promise<DeviceScreenshot | null> => {
      const shot = await deps.devices.screenshot(device, (defaultPath) =>
        chooseScreenshotPath(event.sender, defaultPath),
      );
      // The one file *Show in Finder* may now show.
      if (shot !== null) noteScreenshot(shot.path);
      return shot;
    },

    revealScreenshot: (_event, path: string): void => {
      if (!wasScreenshot(path)) {
        throw new Error('That file was not saved by this session.');
      }
      shell.showItemInFolder(path);
    },
  },
  };

  // Each channel once, its arguments decoded before its handler runs.
  serveChannels(handlers, (name, handle) =>
    ipcMain.handle(name, (event, ...args: unknown[]) => handle(event, args)),
  );
}
