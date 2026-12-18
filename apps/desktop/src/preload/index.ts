import type {
  AssetId,
  AssetImportResult,
  AssetManifest,
  DeviceLogs,
  DeviceScreenshot,
  DeviceServerStatus,
  ImportSessionState,
  AssetChange,
  LayoutPreferences,
  ShortcutPreferences,
  MaterialDef,
  OpenProject,
  PhysicsMaterialDef,
  ProjectContents,
  ProjectFile,
  ProjectSummary,
} from '@three-studio/core';
/*
 * The channel names, from the one table that has them. Written here as
 * literals until now, and written again in `ipc.ts` — forty-seven of them,
 * twice, with a typo landing as `No handler registered` at run time.
 */
import {
  type ExportProgress,
  type ExportResult,
  IPC_EVENTS,
  IPC_INVOKE,
  type Platform,
  type SceneChange,
  type ScriptBuildResult,
  type StudioBridge,
} from '@three-studio/host-api';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { windowIdentity } from './windowIdentity';

/**
 * What this window is, read from what it was handed.
 *
 * Through argv and the URL rather than over IPC because the renderer needs its
 * role before the first render: asking for it would paint the launcher shell
 * for a frame inside the editor window, and vice versa. The reading is in
 * `windowIdentity.ts`, where it can be run without a window.
 */
const identity = windowIdentity(process.argv, location.search);

/**
 * Everything the renderer is allowed to reach in the main process goes through
 * this object. It stays small and explicit on purpose — each addition widens
 * the surface a project file or user script can attack.
 */
const bridge: StudioBridge = {
  platform: process.platform as Platform,
  windowRole: identity.windowRole,
  projectPath: identity.projectPath,
  sceneId: identity.sceneId,
  versions: {
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
  },
  smoke: identity.smoke,
  project: {
    listRecent: (): Promise<ProjectSummary[]> => ipcRenderer.invoke(IPC_INVOKE.project.listRecent),
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke(IPC_INVOKE.project.pickDirectory),
    create: (input): Promise<OpenProject> => ipcRenderer.invoke(IPC_INVOKE.project.create, input),
    open: (projectPath, sceneId): Promise<OpenProject> =>
      ipcRenderer.invoke(IPC_INVOKE.project.open, projectPath, sceneId),
    switchScene: (sceneId): Promise<boolean> =>
      ipcRenderer.invoke(IPC_INVOKE.project.switchScene, sceneId),
    openSceneWindow: (sceneId): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.project.openSceneWindow, sceneId),
    browseAndOpen: (): Promise<OpenProject | null> => ipcRenderer.invoke(IPC_INVOKE.project.browseAndOpen),
    launch: (projectPath): Promise<void> => ipcRenderer.invoke(IPC_INVOKE.project.launch, projectPath),
    browseForProject: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC_INVOKE.project.browseForProject),
    saveScene: (input): Promise<void> => ipcRenderer.invoke(IPC_INVOKE.project.saveScene, input),
    readScene: (scenePath): Promise<string> =>
      ipcRenderer.invoke(IPC_INVOKE.project.readScene, scenePath),
    createScene: (name, contents): Promise<SceneChange> =>
      ipcRenderer.invoke(IPC_INVOKE.project.createScene, name, contents),
    duplicateScene: (sceneId, name): Promise<SceneChange> =>
      ipcRenderer.invoke(IPC_INVOKE.project.duplicateScene, sceneId, name),
    renameScene: (sceneId, name): Promise<SceneChange> =>
      ipcRenderer.invoke(IPC_INVOKE.project.renameScene, sceneId, name),
    deleteScene: (sceneId): Promise<ProjectContents> =>
      ipcRenderer.invoke(IPC_INVOKE.project.deleteScene, sceneId),
    setStartScene: (sceneId): Promise<ProjectContents> =>
      ipcRenderer.invoke(IPC_INVOKE.project.setStartScene, sceneId),
    forget: (projectPath): Promise<void> => ipcRenderer.invoke(IPC_INVOKE.project.forget, projectPath),
    close: (): Promise<void> => ipcRenderer.invoke(IPC_INVOKE.project.close),
    setDirty: (dirty): void => ipcRenderer.send(IPC_EVENTS.setDirty, dirty),
    updateSettings: (patch): Promise<ProjectFile> =>
      ipcRenderer.invoke(IPC_INVOKE.project.updateSettings, patch),
    onProjectChanged: (listener) => {
      const handler = (_event: unknown, contents: ProjectContents) => listener(contents);
      ipcRenderer.on(IPC_EVENTS.projectChanged, handler);
      return () => ipcRenderer.off(IPC_EVENTS.projectChanged, handler);
    },
  },
  assets: {
    list: (): Promise<AssetManifest> => ipcRenderer.invoke(IPC_INVOKE.assets.list),
    openImport: (sourcePaths, folder): Promise<ImportSessionState> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.openImport, sourcePaths, folder),
    browseAndOpenImport: (folder): Promise<ImportSessionState> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.browseAndOpenImport, folder),
    commitImport: (sessionId, plan): Promise<AssetImportResult> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.commitImport, sessionId, plan),
    cancelImport: (sessionId): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.cancelImport, sessionId),
    remove: (assetPath): Promise<AssetChange> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.remove, assetPath),
    move: (assetPath, targetFolder): Promise<AssetChange> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.move, assetPath, targetFolder),
    createFolder: (folder): Promise<AssetChange> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.createFolder, folder),
    renameFolder: (folder, name): Promise<AssetChange> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.renameFolder, folder, name),
    removeFolder: (folder): Promise<AssetChange> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.removeFolder, folder),
    updateSettings: (assetPath, settings): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.updateSettings, assetPath, settings),
    readMaterials: (): Promise<Record<string, MaterialDef>> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.readMaterials),
    createMaterial: (name, material): Promise<AssetId> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.createMaterial, name, material),
    readPrefabs: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.readPrefabs),
    createPrefab: (name, prefabJson, assetId): Promise<AssetId> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.createPrefab, name, prefabJson, assetId),
    saveMaterial: (assetPath, material): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.saveMaterial, assetPath, material),
    savePrefab: (assetPath, prefabJson, assetId): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.savePrefab, assetPath, prefabJson, assetId),
    readPhysicsMaterials: (): Promise<Record<string, PhysicsMaterialDef>> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.readPhysicsMaterials),
    createPhysicsMaterial: (name, material): Promise<AssetId> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.createPhysicsMaterial, name, material),
    savePhysicsMaterial: (assetPath, material): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.savePhysicsMaterial, assetPath, material),
    revealInFileManager: (assetPath): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.assets.revealInFileManager, assetPath),
    pathForFile: (file): string => webUtils.getPathForFile(file),
  },
  scripts: {
    build: (): Promise<ScriptBuildResult> => ipcRenderer.invoke(IPC_INVOKE.scripts.build),
    create: (name): Promise<string> => ipcRenderer.invoke(IPC_INVOKE.scripts.create, name),
    writeTypings: (text): Promise<void> => ipcRenderer.invoke(IPC_INVOKE.scripts.writeTypings, text),
  },
  build: {
    export: (): Promise<ExportResult> => ipcRenderer.invoke(IPC_INVOKE.build.export),
    chooseOutputDir: (profileId): Promise<string | null> =>
      ipcRenderer.invoke(IPC_INVOKE.build.chooseOutputDir, profileId),
    outputDirs: (): Promise<Record<string, string>> => ipcRenderer.invoke(IPC_INVOKE.build.outputDirs),
    onProgress: (listener) => {
      const handler = (_event: unknown, progress: ExportProgress) => listener(progress);
      ipcRenderer.on(IPC_EVENTS.buildProgress, handler);
      return () => ipcRenderer.off(IPC_EVENTS.buildProgress, handler);
    },
    revealOutput: (outputDir): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.build.revealOutput, outputDir),
  },
  preferences: {
    loadLayouts: (): Promise<LayoutPreferences> => ipcRenderer.invoke(IPC_INVOKE.preferences.loadLayouts),
    saveLayouts: (preferences): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.preferences.saveLayouts, preferences),
    loadShortcuts: (): Promise<ShortcutPreferences> =>
      ipcRenderer.invoke(IPC_INVOKE.preferences.loadShortcuts),
    saveShortcuts: (preferences): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.preferences.saveShortcuts, preferences),
  },
  devices: {
    status: (): Promise<DeviceServerStatus> => ipcRenderer.invoke(IPC_INVOKE.devices.status),
    start: (): Promise<DeviceServerStatus> => ipcRenderer.invoke(IPC_INVOKE.devices.start),
    stop: (): Promise<DeviceServerStatus> => ipcRenderer.invoke(IPC_INVOKE.devices.stop),
    launch: (snapshot): Promise<DeviceServerStatus | null> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.launch, snapshot),
    saveSettings: (patch): Promise<DeviceServerStatus> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.saveSettings, patch),
    reclaimPort: (): Promise<DeviceServerStatus> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.reclaimPort),
    regenerateToken: (): Promise<DeviceServerStatus> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.regenerateToken),
    restart: (device): Promise<DeviceServerStatus> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.restart, device),
    screenshot: (device): Promise<DeviceScreenshot | null> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.screenshot, device),
    revealScreenshot: (path): Promise<void> =>
      ipcRenderer.invoke(IPC_INVOKE.devices.revealScreenshot, path),
    onChanged: (listener) => {
      const handler = (_event: unknown, status: DeviceServerStatus) => listener(status);
      ipcRenderer.on(IPC_EVENTS.devicesChanged, handler);
      return () => ipcRenderer.off(IPC_EVENTS.devicesChanged, handler);
    },
    onLog: (listener) => {
      const handler = (_event: unknown, logs: DeviceLogs) => listener(logs);
      ipcRenderer.on(IPC_EVENTS.devicesLog, handler);
      return () => ipcRenderer.off(IPC_EVENTS.devicesLog, handler);
    },
  },
};

contextBridge.exposeInMainWorld('studio', bridge);
