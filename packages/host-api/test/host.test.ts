import { describe, expect, it, vi } from 'vitest';
import { CHANNELS, EVENTS, hearEvent, sendEvent, serveChannels, type BridgeHandlers, type HostHandle } from '../src/index';
import { samples } from './samples';

/*
 * The host's side: every channel registered once, with its handler, and the
 * arguments decoded before the handler runs.
 */

/** A handler table answering each call with its sample's reply, and recording which ran with what. */
function handlers(ran: [string, readonly unknown[]][]): BridgeHandlers<string> {
  const answer =
    <R>(name: string, reply: R) =>
    (_event: string, ...args: readonly unknown[]): R => {
      ran.push([name, args]);
      return reply;
    };
  return {
    project: {
      listRecent: answer('listRecent', samples.project.listRecent.reply),
      pickDirectory: answer('pickDirectory', samples.project.pickDirectory.reply),
      create: answer('create', samples.project.create.reply),
      open: answer('open', samples.project.open.reply),
      focusScene: answer('focusScene', samples.project.focusScene.reply),
      switchScene: answer('switchScene', samples.project.switchScene.reply),
      openSceneWindow: answer('openSceneWindow', undefined),
      browseAndOpen: answer('browseAndOpen', samples.project.browseAndOpen.reply),
      launch: answer('launch', undefined),
      browseForProject: answer('browseForProject', samples.project.browseForProject.reply),
      saveScene: answer('saveScene', undefined),
      readScene: answer('readScene', samples.project.readScene.reply),
      createScene: answer('createScene', samples.project.createScene.reply),
      duplicateScene: answer('duplicateScene', samples.project.duplicateScene.reply),
      renameScene: answer('renameScene', samples.project.renameScene.reply),
      deleteScene: answer('deleteScene', samples.project.deleteScene.reply),
      setStartScene: answer('setStartScene', samples.project.setStartScene.reply),
      forget: answer('forget', undefined),
      close: answer('close', undefined),
      setSettings: answer('setSettings', samples.project.setSettings.reply),
    },
    assets: {
      list: answer('list', samples.assets.list.reply),
      openImport: answer('openImport', samples.assets.openImport.reply),
      browseAndOpenImport: answer('browseAndOpenImport', samples.assets.browseAndOpenImport.reply),
      commitImport: answer('commitImport', samples.assets.commitImport.reply),
      cancelImport: answer('cancelImport', undefined),
      remove: answer('remove', samples.assets.remove.reply),
      move: answer('move', samples.assets.move.reply),
      createFolder: answer('createFolder', samples.assets.createFolder.reply),
      renameFolder: answer('renameFolder', samples.assets.renameFolder.reply),
      removeFolder: answer('removeFolder', samples.assets.removeFolder.reply),
      updateSettings: answer('updateSettings', undefined),
      readMaterials: answer('readMaterials', samples.assets.readMaterials.reply),
      createMaterial: answer('createMaterial', samples.assets.createMaterial.reply),
      readPrefabs: answer('readPrefabs', samples.assets.readPrefabs.reply),
      createPrefab: answer('createPrefab', samples.assets.createPrefab.reply),
      saveMaterial: answer('saveMaterial', undefined),
      savePrefab: answer('savePrefab', undefined),
      readPhysicsMaterials: answer('readPhysicsMaterials', samples.assets.readPhysicsMaterials.reply),
      createPhysicsMaterial: answer('createPhysicsMaterial', samples.assets.createPhysicsMaterial.reply),
      savePhysicsMaterial: answer('savePhysicsMaterial', undefined),
      revealInFileManager: answer('revealInFileManager', undefined),
    },
    scripts: {
      build: answer('build', samples.scripts.build.reply),
      create: answer('create', samples.scripts.create.reply),
      writeTypings: answer('writeTypings', undefined),
    },
    build: {
      export: answer('export', samples.build.export.reply),
      chooseOutputDir: answer('chooseOutputDir', samples.build.chooseOutputDir.reply),
      outputDirs: answer('outputDirs', samples.build.outputDirs.reply),
      revealOutput: answer('revealOutput', undefined),
    },
    preferences: {
      loadLayouts: answer('loadLayouts', samples.preferences.loadLayouts.reply),
      saveLayouts: answer('saveLayouts', undefined),
      loadShortcuts: answer('loadShortcuts', samples.preferences.loadShortcuts.reply),
      saveShortcuts: answer('saveShortcuts', undefined),
    },
    settings: {
      application: answer('application', samples.settings.application.reply),
      setApplication: answer('setApplication', samples.settings.setApplication.reply),
    },
    devices: {
      status: answer('status', samples.devices.status.reply),
      start: answer('start', samples.devices.start.reply),
      stop: answer('stop', samples.devices.stop.reply),
      launch: answer('launch', samples.devices.launch.reply),
      saveSettings: answer('saveSettings', samples.devices.saveSettings.reply),
      reclaimPort: answer('reclaimPort', samples.devices.reclaimPort.reply),
      regenerateToken: answer('regenerateToken', samples.devices.regenerateToken.reply),
      restart: answer('restart', samples.devices.restart.reply),
      screenshot: answer('screenshot', samples.devices.screenshot.reply),
      revealScreenshot: answer('revealScreenshot', undefined),
    },
  };
}

function served(ran: [string, readonly unknown[]][]): Map<string, HostHandle<string>> {
  const registered = new Map<string, HostHandle<string>>();
  serveChannels(handlers(ran), (name, handle) => {
    if (registered.has(name)) throw new Error(`${name} registered twice`);
    registered.set(name, handle);
  });
  return registered;
}

describe('the host', () => {
  it('registers every channel once', () => {
    const names = Object.values(CHANNELS).flatMap((group) => Object.values(group).map((channel) => channel.name));
    expect([...served([]).keys()].sort()).toEqual(names.sort());
  });

  it('runs a handler with the arguments decoded, and answers what it answered', async () => {
    const ran: [string, readonly unknown[]][] = [];
    const open = served(ran).get(CHANNELS.project.open.name);
    expect(await open?.('window', ['/projects/Samples', null])).toEqual(samples.project.open.reply);
    expect(ran).toEqual([['open', ['/projects/Samples', null]]]);
  });

  it('never runs a handler with arguments its channel refuses', async () => {
    const ran: [string, readonly unknown[]][] = [];
    const readScene = served(ran).get(CHANNELS.project.readScene.name);
    await expect(readScene?.('window', [42])).rejects.toThrow('project:readScene: arguments refused\n[0]: expected a string, found 42');
    await expect(readScene?.('window', [])).rejects.toThrow('expected 1 argument, found 0');
    expect(ran).toEqual([]);
  });

  it('sends an event by its name, and hears the window\'s message through its decoder', () => {
    const sent: [string, unknown][] = [];
    sendEvent({ send: (name, value) => void sent.push([name, value]) }, EVENTS.buildProgress, { fraction: 1, step: 'Done' });
    expect(sent).toEqual([['build:progress', { fraction: 1, step: 'Done' }]]);

    const dirty = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hear = hearEvent(EVENTS.setDirty, dirty);
    hear('window', true);
    hear('window', 'yes');
    expect(dirty.mock.calls).toEqual([['window', true]]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
