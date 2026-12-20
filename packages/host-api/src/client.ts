import { formatDiagnostics } from '@three-studio/core';
import type { StudioBridge, WindowIdentity } from './bridge';
import { CHANNELS, EVENTS, type Channel, type HostEvent } from './channels';

/** How a window reaches its host: Electron's `ipcRenderer` in the preload, a fake in a test. */
export interface HostTransport {
  invoke(name: string, args: readonly unknown[]): Promise<unknown>;
  send(name: string, value: unknown): void;
  /** Listens to a message from the host; answers how to stop. */
  on(name: string, listener: (value: unknown) => void): () => void;
  /** The absolute path of a dropped file: local, synchronous, no message. */
  pathForFile(file: File): string;
}

/**
 * The bridge a window holds: each call sent on its channel, its reply decoded
 * before the caller hears it; each event decoded before its listener does.
 *
 * Decoded here, in the preload, so that the window's own world never holds a
 * reply nobody checked. A reply refused rejects the call with the channel's
 * name and every fault — the caller's failure path shows it, as any error the
 * host raised. An event refused never reaches its listener; it is logged where
 * a defect is looked for.
 *
 * Literal, member by member, so that `StudioBridge` checks it is total.
 */
export function createStudioBridge(transport: HostTransport, identity: WindowIdentity): StudioBridge {
  const call =
    <A extends readonly unknown[], R>(channel: Channel<A, R>) =>
    async (...args: A): Promise<R> => {
      const reply = channel.reply(await transport.invoke(channel.name, args), []);
      if (reply.ok) return reply.value;
      throw new Error(formatDiagnostics(`${channel.name}: reply refused`, reply.diagnostics));
    };
  const listen =
    <T>(event: HostEvent<T>) =>
    (listener: (value: T) => void): (() => void) =>
      transport.on(event.name, (value) => {
        const decoded = event.decode(value, []);
        if (decoded.ok) listener(decoded.value);
        else console.error(formatDiagnostics(`${event.name}: event refused`, decoded.diagnostics));
      });
  const { project, assets, scripts, build, preferences, settings, devices } = CHANNELS;

  return {
    platform: identity.platform,
    windowRole: identity.windowRole,
    projectPath: identity.projectPath,
    sceneId: identity.sceneId,
    versions: identity.versions,
    smoke: identity.smoke,
    project: {
      listRecent: call(project.listRecent),
      pickDirectory: call(project.pickDirectory),
      create: call(project.create),
      open: call(project.open),
      focusScene: call(project.focusScene),
      switchScene: call(project.switchScene),
      openSceneWindow: call(project.openSceneWindow),
      browseAndOpen: call(project.browseAndOpen),
      launch: call(project.launch),
      browseForProject: call(project.browseForProject),
      saveScene: call(project.saveScene),
      readScene: call(project.readScene),
      createScene: call(project.createScene),
      duplicateScene: call(project.duplicateScene),
      renameScene: call(project.renameScene),
      deleteScene: call(project.deleteScene),
      setStartScene: call(project.setStartScene),
      forget: call(project.forget),
      close: call(project.close),
      setSettings: call(project.setSettings),
      setDirty: (dirty) => transport.send(EVENTS.setDirty.name, dirty),
      onProjectChanged: listen(EVENTS.projectChanged),
    },
    assets: {
      list: call(assets.list),
      openImport: call(assets.openImport),
      browseAndOpenImport: call(assets.browseAndOpenImport),
      commitImport: call(assets.commitImport),
      cancelImport: call(assets.cancelImport),
      remove: call(assets.remove),
      move: call(assets.move),
      createFolder: call(assets.createFolder),
      renameFolder: call(assets.renameFolder),
      removeFolder: call(assets.removeFolder),
      updateSettings: call(assets.updateSettings),
      readMaterials: call(assets.readMaterials),
      createMaterial: call(assets.createMaterial),
      readPrefabs: call(assets.readPrefabs),
      createPrefab: call(assets.createPrefab),
      saveMaterial: call(assets.saveMaterial),
      savePrefab: call(assets.savePrefab),
      readPhysicsMaterials: call(assets.readPhysicsMaterials),
      createPhysicsMaterial: call(assets.createPhysicsMaterial),
      savePhysicsMaterial: call(assets.savePhysicsMaterial),
      revealInFileManager: call(assets.revealInFileManager),
      pathForFile: (file) => transport.pathForFile(file),
    },
    scripts: {
      build: call(scripts.build),
      create: call(scripts.create),
      writeTypings: call(scripts.writeTypings),
    },
    build: {
      export: call(build.export),
      chooseOutputDir: call(build.chooseOutputDir),
      outputDirs: call(build.outputDirs),
      onProgress: listen(EVENTS.buildProgress),
      revealOutput: call(build.revealOutput),
    },
    preferences: {
      loadLayouts: call(preferences.loadLayouts),
      saveLayouts: call(preferences.saveLayouts),
      loadShortcuts: call(preferences.loadShortcuts),
      saveShortcuts: call(preferences.saveShortcuts),
    },
    settings: {
      application: call(settings.application),
      setApplication: call(settings.setApplication),
      onChanged: listen(EVENTS.settingsChanged),
      onAppDataRefused: listen(EVENTS.appDataRefused),
    },
    devices: {
      status: call(devices.status),
      start: call(devices.start),
      stop: call(devices.stop),
      launch: call(devices.launch),
      saveSettings: call(devices.saveSettings),
      reclaimPort: call(devices.reclaimPort),
      regenerateToken: call(devices.regenerateToken),
      restart: call(devices.restart),
      screenshot: call(devices.screenshot),
      revealScreenshot: call(devices.revealScreenshot),
      onChanged: listen(EVENTS.devicesChanged),
      onLog: listen(EVENTS.devicesLog),
    },
  };
}
