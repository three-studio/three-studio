import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  PROJECT_FILE_NAME,
  assetKindInfo,
  type AssetEntry,
  type AssetId,
  type AssetImportResult,
  type AssetManifest,
  type AssetSettingsJson,
  type ImportPlanItem,
  type ImportSessionState,
  type ProjectContents,
  type ProjectFile,
  type SettingsJson,
  type AssetChange,
  type CoreRegistries,
  type LayoutPreferences,
  type DeviceScreenshot,
  type DeviceServerStatus,
  type LaunchSnapshotJson,
  type OpenProject,
  type PortHolder,
  type ProjectSummary,
  type SceneId,
  receiveLaunch,
} from '@three-studio/core';
import {
  EVENTS,
  sendEvent,
  type BridgeHandlers,
  type ExportResult,
  type SceneChange,
  type ScriptBuildResult,
} from '@three-studio/host-api';
import { MissingFileError, isNotFound, projectSettings, readProject, resolveInside } from '@three-studio/project';
import { createDocument, readLibraryTexts, saveDocument } from './assetLibraries';
import {
  createAssetFolder,
  moveAsset,
  removeAsset,
  removeAssetFolder,
  renameAssetFolder,
} from './assetMutations';
import { applyAssetSettings, scanAssets } from './assetScan';
import type { DeviceServer } from './devices/DeviceServer';
import { importSessions } from './import/ImportSession';
import type { AppData } from './appData';
import type { AppSettings } from './appSettings';
import { LAYOUTS_FILE, saveLayoutPreferences } from './preferences';
import { exportBuild, requireBuildProfile } from './build/exportBuild';
import { readOutputFolders, rememberOutputFolder } from './build/outputFoldersFile';
import { buildScripts, createScript, writeScriptTypings } from './scripts';
import { forget, listRecent, remember } from './recentProjects';
import type { Session } from './session';
import type { Sender, Windows } from './windows';

/**
 * What a handler is given of the call it answers: the window that made it, to
 * answer for the right one and to parent a dialog to it. Electron's own event
 * is one.
 */
export interface CallEvent {
  readonly sender: Sender;
}

/**
 * What the handlers need from outside themselves: the process's registries, the
 * session, the window table, the device server and Three Studio's own files.
 *
 * Given by the main's root, which made each of them, and none of it Electron's
 * by name: `import { ipcMain } from 'electron'` once put every rule here out of
 * a test's reach. What a window does when a scene changes under it is a policy
 * of the table's, which the handlers ask for rather than contain; and the
 * device server is one per process, so a test hands in one listening on
 * loopback.
 */
export interface IpcDeps {
  /** Every component type the handlers decode a scene, a prefab or a launch through. */
  registries: CoreRegistries;
  session: Session;
  windows: Pick<
    Windows,
    | 'openEditor'
    | 'openSceneWindow'
    | 'focusScene'
    | 'switchScene'
    | 'noteScene'
    | 'isSceneOpenElsewhere'
    | 'editorContents'
    | 'pickPaths'
    | 'pickSavePath'
    | 'ask'
    | 'showItemInFolder'
    | 'openPath'
  >;
  devices: DeviceServer;
  /** Three Studio's own files: the layouts, the recents, the output folders. */
  appData: AppData;
  appSettings: AppSettings;
  /** Where an export looks for the prebuilt player. */
  templateRoots: readonly string[];
  /** What the windows were told, said in development. */
  trace: (line: string) => void;
}

/**
 * Asks, in a native dialog, before another Three Studio is quit to free a port.
 *
 * In the main process, and asynchronous: the renderer cannot answer it for
 * itself, so a script calling the bridge gets this dialog and never a kill,
 * and the server goes on answering phones while it is open.
 */
async function confirmQuit(
  windows: Pick<Windows, 'ask'>,
  from: number,
  holder: PortHolder,
  port: number,
): Promise<boolean> {
  const program = holder.program === null ? '' : `: ${holder.program}`;
  const pressed = await windows.ask(from, {
    type: 'warning',
    buttons: ['Cancel', 'Quit It'],
    defaultId: 0,
    cancelId: 0,
    message: 'Quit the other Three Studio?',
    detail:
      `It holds port ${port} (process ${holder.pid}${program}). Quitting it closes its windows, ` +
      'and whatever it has not saved is lost.',
  });
  return pressed === 1;
}

/**
 * Every capability the renderer has. Handlers are the trust boundary: the
 * renderer is sandboxed and cannot touch the file system on its own, so
 * anything reachable from the page has to be justified here.
 *
 * Served by the main's root, which decodes each call's arguments before its
 * handler runs (`serveChannels`).
 */
export function createHandlers(deps: IpcDeps): BridgeHandlers<CallEvent> {
  const { registries, session, windows, devices, appData, appSettings, templateRoots, trace } = deps;

  /** Puts a project just opened at the top of the launcher's recents, and hands it straight back. */
  const remembered = async (opened: OpenProject): Promise<OpenProject> => {
    await remember(appData, opened.summary);
    return opened;
  };

  /**
   * Tells the other windows that the project file has moved on.
   *
   * They each hold a copy, taken when they opened. Without this, a scene
   * created, renamed or deleted in one window is invisible in every other one:
   * a stale scene menu, a title showing a name nobody uses any more, and a
   * start-scene radio on a choice that has been replaced. The window that asked
   * already has the answer as the call's return value.
   */
  const announce = <T>(contents: ProjectContents, from: Sender, result: T): T => {
    let told = 0;
    for (const editor of windows.editorContents()) {
      if (editor.id !== from.id && !editor.isDestroyed()) {
        // The scene list as well as the file: it is the `scenes/` directory
        // now, and a renderer cannot read one. Without it a scene created in
        // this window would be missing from every other window's menu until
        // that window was reloaded.
        sendEvent(editor, EVENTS.projectChanged, contents);
        told += 1;
      }
    }
    if (told > 0) trace(`project change sent to ${told}`);
    return result;
  };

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
   * often has to know which window asked — which one shows another scene, which
   * one to parent a dialog to.
   */
  return {
  project: {
    launch: (_event, projectPath: string): void => {
      windows.openEditor(projectPath);
    },

    browseForProject: async (event): Promise<string | null> => {
      const [picked] = await windows.pickPaths(event.sender.id, {
        title: 'Open Project',
        properties: ['openFile'],
        filters: [{ name: 'Three Studio Project', extensions: ['json'] }],
      });
      if (picked === undefined) return null;
      // The picker selects project.json; the project is the directory holding it.
      return picked.endsWith(PROJECT_FILE_NAME) ? dirname(picked) : picked;
    },

    listRecent: (): Promise<ProjectSummary[]> => listRecent(appData),

    forget: (_event, projectPath: string): Promise<void> => {
      return forget(appData, projectPath);
    },

    pickDirectory: async (event): Promise<string | null> => {
      const [picked] = await windows.pickPaths(event.sender.id, { properties: ['openDirectory', 'createDirectory'] });
      return picked ?? null;
    },

    create: async (_event, input: { name: string; directory: string }): Promise<OpenProject> => {
      const project = await session.create(input.name, input.directory);
      return remembered(await project.load(null));
    },

    open: async (event, projectPath: string, sceneId: SceneId | null): Promise<OpenProject> => {
      const project = await session.open(projectPath);
      const opened = await remembered(await project.load(sceneId));
      // A window opened without a scene id lands on the start scene, and this
      // is where the main process learns which that was — see `noteScene`.
      windows.noteScene(event.sender.id, opened.sceneId);
      return opened;
    },

    close: () => {
      // Any import still open belongs to a project that is not open any more, and
      // its staged sources were checked against a manifest nobody can reach.
      const left = session.release();
      if (left !== null) importSessions.closeProject(left.path);
    },

    browseAndOpen: async (event): Promise<OpenProject | null> => {
      const [picked] = await windows.pickPaths(event.sender.id, {
        title: 'Open Project',
        properties: ['openFile'],
        filters: [{ name: 'Three Studio Project', extensions: ['json'] }],
      });
      if (picked === undefined) return null;
      // The picker selects project.json; the project is the directory holding it.
      const project = await session.open(picked.endsWith(PROJECT_FILE_NAME) ? dirname(picked) : picked);
      return remembered(await project.load(null));
    },

    saveScene: (
      _event,
      input: { projectPath: string; scenePath: string; contents: string },
    ): Promise<void> => {
      return session.requireProject().saveScene(input.scenePath, input.contents);
    },

  // Reading a scene other than the open one is what a running game does when
  // it moves to the next level. Guarded like everything else: the renderer
  // names a path, and the project proves it stayed inside its folder.
    readScene: (_event, scenePath: string): Promise<string> => {
      return session.requireProject().readScene(scenePath);
    },

  /*
   * A window changes scene itself, in place, having asked about its own unsaved
   * work. What it cannot do itself is know which scenes the other windows show:
   * it asks first whether another one does, and claims the scene last, when the
   * main notes it there — or refuses, if another window came to show it since.
   */
    focusScene: (event, sceneId: SceneId): boolean => {
      return windows.focusScene(event.sender.id, sceneId);
    },

    switchScene: (event, sceneId: SceneId): boolean => {
      return windows.switchScene(event.sender.id, sceneId);
    },

    openSceneWindow: (_event, sceneId: SceneId): void => {
      windows.openSceneWindow(sceneId);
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
      const change = await session.requireProject().createScene(name, contents);
      // A Save As: the asking window goes on editing this document under the
      // new id. Noted before `announce`, with nothing awaited in between, so no
      // other window hears of the scene while the table says nobody shows it —
      // it would open it a second time. A new scene is not noted: its window
      // switches to it next, `switchScene` notes that, and a Cancel at the
      // window's prompt leaves it where it was.
      if (contents !== null) windows.noteScene(event.sender.id, change.scene.id);
      return announce(change, event.sender, change);
    },

    duplicateScene: async (event, sceneId: SceneId, name: string): Promise<SceneChange> => {
      const change = await session.requireProject().duplicateScene(sceneId, name);
      return announce(change, event.sender, change);
    },

    renameScene: async (event, sceneId: SceneId, name: string): Promise<SceneChange> => {
      const change = await session.requireProject().renameScene(sceneId, name);
      return announce(change, event.sender, change);
    },

    deleteScene: async (event, sceneId: SceneId): Promise<ProjectContents> => {
      // Refused rather than left to go wrong later: the file would go, the other
      // window would stay open on it, and its next save would write back a scene
      // the project no longer lists.
      if (windows.isSceneOpenElsewhere(event.sender.id, sceneId)) {
        throw new Error('That scene is open in another window. Close that window first.');
      }
      const contents = await session.requireProject().deleteScene(sceneId);
      return announce(contents, event.sender, contents);
    },

    setStartScene: async (event, sceneId: SceneId): Promise<ProjectContents> => {
      const contents = await session.requireProject().setStartScene(sceneId);
      return announce(contents, event.sender, contents);
    },

    setSettings: async (event, change: SettingsJson): Promise<ProjectFile> => {
      // The asker gets the file it changed. The others hold the scene list with
      // it, so they are sent the whole: the file alone would leave them adopting
      // an empty list.
      const contents = await session.requireProject().setSettings(change);
      return announce(contents, event.sender, contents.project);
    },
  },
  assets: {
    list: (): Promise<AssetManifest> => scanAssets(registries, session.requireProject().path),

    openImport: (_event, sourcePaths: readonly string[], folder: string): Promise<ImportSessionState> => {
      return importSessions.start(registries, session.requireProject().path, sourcePaths, folder);
    },

    browseAndOpenImport: async (event, folder: string): Promise<ImportSessionState> => {
      const projectPath = session.requireProject().path;
      const picked = await windows.pickPaths(event.sender.id, {
        title: 'Import Assets',
        // Folders too: dropping one onto the panel already works, and a picker
        // that refused what a drop accepts would be the odd one out.
        properties: ['openFile', 'multiSelections', 'openDirectory'],
        filters: [...assetKindInfo(registries)].map(([kind, info]) => ({
          name: registries.assetKinds.get(kind)?.plural ?? kind,
          extensions: [...info.extensions],
        })),
      });

      if (picked.length === 0) return { sessionId: '', files: [], folder };
      return importSessions.start(registries, projectPath, picked, folder);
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
      return removeAsset(registries, session.requireProject().path, assetPath);
    },

    move: (_event, assetPath: string, targetFolder: string): Promise<AssetChange> => {
      return moveAsset(registries, session.requireProject().path, assetPath, targetFolder);
    },

    createFolder: (_event, folder: string): Promise<AssetChange> => {
      return createAssetFolder(session.requireProject().path, folder);
    },

    renameFolder: (_event, folder: string, name: string): Promise<AssetChange> => {
      return renameAssetFolder(session.requireProject().path, folder, name);
    },

    removeFolder: (_event, folder: string): Promise<AssetChange> => {
      return removeAssetFolder(session.requireProject().path, folder);
    },

    setSettings: (_event, assetPath: string, settings: AssetSettingsJson): Promise<AssetEntry> => {
      // Decoded inside, by the sidecar's kind; see there.
      return applyAssetSettings(registries, session.requireProject().path, assetPath, settings);
    },

    readLibraries: async (): Promise<Record<string, Record<string, string>>> => {
      // Each file as it is, from one scan: the window decodes it with its own
      // registries, and names the ones it refuses.
      const projectPath = session.requireProject().path;
      return readLibraryTexts(registries, projectPath, await scanAssets(registries, projectPath));
    },

    createDocument: (_event, kind: string, name: string, text: string, assetId: AssetId): Promise<AssetId> => {
      // Decoded as a file, with the registries: a prefab may have been read off
      // the disk written by a build that knew a component type this one does
      // not, and reading it as a file is what keeps such a type as found
      // instead of inventing a shape for it.
      return createDocument(registries, session.requireProject().path, kind, name, text, assetId);
    },

    saveDocument: (_event, kind: string, assetPath: string, text: string): Promise<void> => {
      return saveDocument(registries, session.requireProject().path, kind, assetPath, text);
    },

    revealInFileManager: async (_event, assetPath: string): Promise<void> => {
      // `showItemInFolder` takes an absolute path, so the guard still applies.
      const target = resolveInside(session.requireProject().path, assetPath);
      // Looked for first, because Electron answers nothing either way: a path
      // with nothing at it — a file moved away in the Finder — opened nothing
      // and said nothing, and the person clicked again.
      try {
        await stat(target);
      } catch (cause) {
        throw isNotFound(cause) ? new MissingFileError(assetPath) : cause;
      }
      windows.showItemInFolder(target);
    },
  },
  scripts: {
    build: (): Promise<ScriptBuildResult> => buildScripts(registries, session.requireProject().path),

    create: (_event, name: string): Promise<string> => {
      return createScript(session.requireProject().path, name);
    },

    // Text, checked by its channel, and written to one file of the open
    // project: what the window generated, or whatever a script made up.
    writeTypings: (_event, text: string): Promise<void> => writeScriptTypings(session.requireProject().path, text),
  },
  build: {
    export: async (event): Promise<ExportResult> => {
      const projectPath = session.requireProject().path;
      // Re-read rather than trusting what the dialog held: the dialog saved the
      // active profile before asking, and the file is what a build has to be
      // reproducible from.
      const project = await readProject(projectPath);
      const { profile, outputDir } = requireBuildProfile(
        projectSettings(registries, projectPath, project),
        await readOutputFolders(appData, projectPath),
      );

      const result = await exportBuild(
        registries,
        projectPath,
        profile,
        outputDir,
        templateRoots,
        (progress) => {
          // `isDestroyed` because an export outlives a window that is closed
          // mid-run, and sending to a dead frame throws.
          if (!event.sender.isDestroyed()) sendEvent(event.sender, EVENTS.buildProgress, progress);
        },
      );
      session.noteExport(outputDir);
      return result;
    },

    chooseOutputDir: async (event, profileId: string): Promise<string | null> => {
      // The id is the one thing the renderer says here, and it only names an
      // entry: the folder is the picker's answer, never a path the renderer sent.
      const projectPath = session.requireProject().path;
      const remembered = (await readOutputFolders(appData, projectPath))[profileId];
      const [chosen] = await windows.pickPaths(event.sender.id, {
        title: 'Build output folder',
        properties: ['openDirectory', 'createDirectory'],
        // Left out, not `undefined`, with nowhere to start in: Electron's type
        // takes no `undefined` there, and reads a missing key as it always has.
        ...(remembered === undefined ? {} : { defaultPath: remembered }),
        buttonLabel: 'Choose',
      });
      if (chosen === undefined) return null;
      if (chosen !== remembered) await rememberOutputFolder(appData, projectPath, profileId, chosen);
      return chosen;
    },

    outputDirs: (): Promise<Record<string, string>> =>
      readOutputFolders(appData, session.requireProject().path),

    revealOutput: (_event, outputDir: string): void => {
      if (!session.wasExported(outputDir)) {
        throw new Error('That folder was not produced by this session.');
      }
      windows.openPath(outputDir);
    },
  },
  preferences: {
    loadLayouts: (): Promise<LayoutPreferences> => appData.read(LAYOUTS_FILE),

    saveLayouts: (_event, preferences: LayoutPreferences): Promise<void> =>
      saveLayoutPreferences(appData, preferences),
  },
  settings: {
    application: (): Promise<SettingsJson> => appSettings.json(),
    setApplication: (_event, change: SettingsJson): Promise<SettingsJson> => appSettings.set(change),
  },
  devices: {
    status: (): Promise<DeviceServerStatus> => devices.status(),

    start: (): Promise<DeviceServerStatus> => devices.start(),

    stop: (): Promise<DeviceServerStatus> => devices.stop(),

    launch: (_event, snapshot: LaunchSnapshotJson): Promise<DeviceServerStatus | null> =>
      // Decoded by its channel, where it arrives: it is whatever the renderer
      // sent, and it becomes the files a phone downloads. Its documents are
      // decoded here, with the registries. See `receiveLaunch`.
      devices.launch(session.requireProject().path, receiveLaunch(registries, snapshot)),

    reclaimPort: (event): Promise<DeviceServerStatus> =>
      devices.reclaimPort((holder, port) => confirmQuit(windows, event.sender.id, holder, port)),

    // It takes nothing, and the token is made here.
    regenerateToken: (): Promise<DeviceServerStatus> => devices.regenerateToken(),

    // The id goes into the trace and is matched against the link's: its
    // channel lets only what a device could have been given get that far.
    restart: (_event, device: string): Promise<DeviceServerStatus> => devices.restart(device),

    screenshot: async (event, device: string): Promise<DeviceScreenshot | null> => {
      const shot = await devices.screenshot(device, (defaultPath) =>
        windows.pickSavePath(event.sender.id, {
          title: 'Save Screenshot',
          defaultPath,
          filters: [{ name: 'PNG Image', extensions: ['png'] }],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        }),
      );
      // The one file *Show in Finder* may now show.
      if (shot !== null) session.noteScreenshot(shot.path);
      return shot;
    },

    revealScreenshot: (_event, path: string): void => {
      if (!session.wasScreenshot(path)) {
        throw new Error('That file was not saved by this session.');
      }
      windows.showItemInFolder(path);
    },
  },
  };
}
