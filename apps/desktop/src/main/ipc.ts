import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  PROJECT_FILE_NAME,
  assetKindInfo,
  type AssetId,
  type AssetImportResult,
  type AssetFolderChange,
  type AssetSnapshot,
  type AssetSettingsJson,
  type ImportPlanItem,
  type ImportSessionState,
  type ProjectContents,
  type ProjectFile,
  type SettingsJson,
  type CoreRegistries,
  type LayoutPreferences,
  type OpenProject,
  type ProjectSummary,
  type SceneId,
} from '@three-studio/core';
import {
  EVENTS,
  sendEvent,
  type BridgeHandlers,
  type ExportResult,
  type SceneChange,
} from '@three-studio/host-api';
import { MissingFileError, isNotFound, resolveInside, type AppData } from '@three-studio/project';
import type { AppSettings } from './appSettings';
import { LAYOUTS_FILE, saveLayoutPreferences } from './preferences';
import { readOutputFolders, rememberOutputFolder } from './build/outputFoldersFile';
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
 * session, the window table and Three Studio's own files.
 *
 * Given by the main's root, which made each of them, and none of it Electron's
 * by name: `import { ipcMain } from 'electron'` once put every rule here out of
 * a test's reach. What a window does when a scene changes under it is a policy
 * of the table's, which the handlers ask for rather than contain. What a
 * feature contributes is served apart, and reads none of this (`backend.ts`).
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
    | 'projectOf'
    | 'editorContents'
    | 'pickPaths'
    | 'showItemInFolder'
    | 'openPath'
  >;
  /** Three Studio's own files: the layouts, the recents, the output folders. */
  appData: AppData;
  appSettings: AppSettings;
  /** What the windows were told, said in development. */
  trace: (line: string) => void;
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
  const { registries, session, windows, appData, appSettings, trace } = deps;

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
  const announce = <T>({ project, scenes, refusedScenes }: ProjectContents, from: Sender, result: T): T => {
    // Rebuilt, never passed on: a call that made a scene hands over its answer,
    // which carries that scene as well, and a window refuses an event holding a
    // field it does not read — the whole of it, the list included.
    const contents: ProjectContents = { project, scenes, refusedScenes };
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
    launch: async (_event, projectPath: string): Promise<void> => {
      await windows.openEditor(projectPath);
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

    open: async (event, sceneId: SceneId | null): Promise<OpenProject> => {
      // The table's word for which project it is, never the window's.
      const path = windows.projectOf(event.sender.id);
      if (path === null) throw new Error('This window was opened for no project.');
      const project = await session.open(path);
      const opened = await remembered(await project.load(sceneId));
      // A window opened without a scene id lands on the start scene, and this
      // is where the main process learns which that was — see `noteScene`.
      windows.noteScene(event.sender.id, opened.sceneId);
      return opened;
    },

    saveScene: (_event, scenePath: string, contents: string): Promise<void> => {
      return session.requireProject().saveScene(scenePath, contents);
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
    list: (): Promise<AssetSnapshot> => session.requireProject().listAssets(),

    openImport: (_event, sourcePaths: readonly string[], folder: string): Promise<ImportSessionState> => {
      return session.requireProject().openImport(sourcePaths, folder);
    },

    browseAndOpenImport: async (event, folder: string): Promise<ImportSessionState> => {
      const project = session.requireProject();
      const importable = assetKindInfo(registries);
      const picked = await windows.pickPaths(event.sender.id, {
        title: 'Import Assets',
        // Folders too: dropping one onto the panel already works, and a picker
        // that refused what a drop accepts would be the odd one out.
        properties: ['openFile', 'multiSelections', 'openDirectory'],
        // In the kinds' own order, whichever module brings each: the first one is the filter the picker opens on.
        filters: registries.assetKinds.values().flatMap(({ id, plural }) => {
          const info = importable.get(id);
          return info === undefined ? [] : [{ name: plural, extensions: [...info.extensions] }];
        }),
      });

      if (picked.length === 0) return { sessionId: '', files: [], folder };
      return project.openImport(picked, folder);
    },

    commitImport: (
      _event,
      sessionId: string,
      plan: readonly ImportPlanItem[],
    ): Promise<AssetImportResult> => {
      return session.requireProject().commitImport(sessionId, plan);
    },

    cancelImport: (_event, sessionId: string): void => {
      session.project()?.cancelImport(sessionId);
    },

    remove: (_event, assetPath: string): Promise<number> => {
      return session.requireProject().removeAsset(assetPath);
    },

    move: (_event, assetPath: string, targetFolder: string): Promise<number> => {
      return session.requireProject().moveAsset(assetPath, targetFolder);
    },

    createFolder: (_event, folder: string): Promise<AssetFolderChange> => {
      return session.requireProject().createAssetFolder(folder);
    },

    renameFolder: (_event, folder: string, name: string): Promise<AssetFolderChange> => {
      return session.requireProject().renameAssetFolder(folder, name);
    },

    removeFolder: (_event, folder: string): Promise<number> => {
      return session.requireProject().removeAssetFolder(folder);
    },

    setSettings: (_event, assetPath: string, settings: AssetSettingsJson): Promise<number> => {
      // Decoded inside, by the sidecar's kind; see there.
      return session.requireProject().setAssetSettings(assetPath, settings);
    },

    createDocument: (_event, kind: string, name: string, text: string, assetId: AssetId, folder: string): Promise<number> => {
      // Decoded as a file, with the registries: a prefab may have been read off
      // the disk written by a build that knew a component type this one does
      // not, and reading it as a file is what keeps such a type as found
      // instead of inventing a shape for it.
      return session.requireProject().createDocument(kind, name, text, assetId, folder);
    },

    saveDocument: (_event, kind: string, assetPath: string, text: string): Promise<number> => {
      return session.requireProject().saveDocument(kind, assetPath, text);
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
  build: {
    export: async (event): Promise<ExportResult> => {
      const project = session.requireProject();
      const profile = await project.buildProfile(null);
      // This computer's, by profile. None is the ordinary state of a new
      // profile, and of a project just opened on another computer, so the
      // message names the panel where one is chosen.
      const outputDir = (await readOutputFolders(appData, project.path))[profile.id];
      if (!outputDir) throw new Error(`"${profile.name}" has no output folder. Choose one in Package.`);
      const result = await project.exportBuild(profile, outputDir, (progress) => {
        // `isDestroyed` because an export outlives a window that is closed
        // mid-run, and sending to a dead frame throws.
        if (!event.sender.isDestroyed()) sendEvent(event.sender, EVENTS.buildProgress, progress);
      });
      session.noteExport(result.outputDir);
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
  };
}
