import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activateCore,
  assertDefined,
  createAssetId,
  createCoreRegistries,
  createMaterial,
  createMeshEntity,
  materialKind,
  prefabKind,
  textureKind,
  type AssetDelta,
} from '@three-studio/core';
import {
  EVENTS,
  createStudioBridge,
  sendEvent,
  serveChannels,
  type HostHandle,
  type HostTransport,
  type WindowIdentity,
} from '@three-studio/host-api';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createAppData } from '../apps/desktop/src/main/appData';
import { createAppSettings } from '../apps/desktop/src/main/appSettings';
import { DeviceServer } from '../apps/desktop/src/main/devices/DeviceServer';
import { createHandlers, type CallEvent } from '../apps/desktop/src/main/ipc';
import { createSession } from '../apps/desktop/src/main/session';
import type { Sender } from '../apps/desktop/src/main/windows';
import { prefabWith } from '../packages/core/test/fixtures';
import { createAssetsService } from '../packages/editor/src/services/createAssetsService';

/*
 * Two windows on one project, from the store of one to the store of the other:
 * the real client, the real handlers and the real project, with Electron's two
 * functions — carry a call, carry an event — written out here.
 *
 * What it holds: whatever one window does to the assets, the other shows, and
 * neither asks for the whole list again to see it. A window used to read every
 * asset and every library after each change of its own, and learned nothing of
 * the other's until it happened to do the same.
 */

/** What crosses between two processes is a copy: nothing one holds is shared with the other. */
const crossed = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const IDENTITY: WindowIdentity = {
  platform: 'darwin',
  windowRole: 'editor',
  projectPath: null,
  sceneId: null,
  versions: { electron: 'test', chrome: 'test', node: 'test' },
  smoke: false,
};

function registriesOf() {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}

/** A new project, open, and as many windows on it as are asked for. */
async function studio() {
  const registries = registriesOf();
  const editors: Sender[] = [];
  const told: AssetDelta[] = [];
  const session = createSession({
    registries,
    playerRoots: [],
    onAssetsChanged: (delta) => {
      told.push(delta);
      for (const editor of editors) sendEvent(editor, EVENTS.assetsChanged, delta);
    },
  });
  const userData = await mkdtemp(join(tmpdir(), 'studio-deltas-data-'));
  const appData = createAppData(userData, () => undefined);
  const appSettings = createAppSettings(appData, registries, () => undefined);
  const devices = new DeviceServer({
    registries,
    appData,
    settings: appSettings,
    certificateFile: join(userData, 'device-certificate.json'),
    templateRoots: [],
    listenHost: '127.0.0.1',
  });
  onTestFinished(async () => {
    await devices.stop();
  });
  const { path } = await session.create('Two Windows', await mkdtemp(join(tmpdir(), 'studio-deltas-')));

  const served = new Map<string, HostHandle<CallEvent>>();
  serveChannels(
    createHandlers({
      registries,
      session,
      windows: {
        openEditor: () => Promise.resolve(null),
        openSceneWindow: () => null,
        focusScene: () => false,
        switchScene: () => true,
        noteScene: () => undefined,
        isSceneOpenElsewhere: () => false,
        editorContents: () => editors,
        projectOf: () => path,
        pickPaths: () => Promise.resolve([]),
        pickSavePath: () => Promise.resolve(null),
        ask: () => Promise.resolve(0),
        showItemInFolder: () => undefined,
        openPath: () => undefined,
      },
      devices,
      appData,
      appSettings,
      trace: () => undefined,
    }),
    (name, handle) => served.set(name, handle),
  );

  /** A window: its assets service over the client its preload builds, and the calls it made. */
  const openWindow = async () => {
    const calls: string[] = [];
    const listeners = new Map<string, (value: unknown) => void>();
    const sender: Sender = {
      id: editors.length + 1,
      isDestroyed: () => false,
      // Later than the send, as between two processes.
      send: (channel, payload) => {
        const copy = crossed(payload);
        setTimeout(() => listeners.get(channel)?.(copy), 0);
      },
    };
    const transport: HostTransport = {
      invoke: async (name, args) => {
        calls.push(name);
        const handle = assertDefined(served.get(name), `a handler on ${name}`);
        return crossed(await handle({ sender }, args.map(crossed)));
      },
      send: () => undefined,
      on: (name, listener) => {
        listeners.set(name, listener);
        return () => listeners.delete(name);
      },
      pathForFile: (file) => file.name,
    };
    const bridge = createStudioBridge(transport, IDENTITY);
    const assets = createAssetsService(registriesOf(), bridge);
    editors.push(sender);
    await assets.refresh();
    expect(assets.store.getState().error).toBeNull();
    return { assets, bridge, calls };
  };
  return { path, told, openWindow };
}

/** What a window shows of the project: every asset, folder and document. */
function shown({ assets }: Awaited<ReturnType<Awaited<ReturnType<typeof studio>>['openWindow']>>) {
  const { manifest, libraries, reloads } = assets.store.getState();
  return {
    manifest,
    documents: new Map([...libraries].map(([kind, library]) => [kind, library.documents])),
    reloads,
  };
}

describe('two windows on one project', () => {
  it('show the same assets whichever of them changed one, and list them once each', async () => {
    const { path, told, openWindow } = await studio();
    const first = await openWindow();
    const second = await openWindow();
    /** The second has heard what the first's last call told. */
    const both = async () => {
      await second.assets.reached(assertDefined(told.at(-1), 'a change told').number);
      expect(shown(second)).toEqual(shown(first));
      return shown(second);
    };

    // A file imported.
    const source = join(await mkdtemp(join(tmpdir(), 'studio-deltas-source-')), 'brick.png');
    await writeFile(source, 'pixels', 'utf8');
    const { sessionId, files } = await first.bridge.assets.openImport([source], '');
    const file = assertDefined(files[0], 'the staged file');
    const imported = await first.bridge.assets.commitImport(sessionId, [
      { fileId: file.id, folder: 'textures/walls', fileName: file.fileName, settings: assertDefined(file.settings, 'its settings') },
    ]);
    await first.assets.reached(imported.number);
    const brick = assertDefined(imported.imported[0], 'the imported id');
    expect((await both()).manifest.assets.map((asset) => [asset.id, asset.path])).toEqual([[brick, 'assets/textures/walls/brick.png']]);

    // A folder renamed.
    expect(await first.assets.renameFolder('textures/walls', 'bricks')).toBe('textures/bricks');
    const renamed = await both();
    expect(renamed.manifest.folders).toContain('textures/bricks');
    expect(second.assets.byId(brick)?.path).toBe('assets/textures/bricks/brick.png');

    // A material and a prefab made, then written again — from the other window.
    const stone = createAssetId();
    await first.assets.createDocument(materialKind, 'Stone', createMaterial('#777777'), stone);
    const box = createMeshEntity('box');
    const crate = { ...prefabWith('Crate', [box], box.entity.id), id: createAssetId() };
    await first.assets.createDocument(prefabKind, 'Crate', crate, crate.id);
    await both();
    expect(second.assets.library(prefabKind).documents.get(crate.id)?.name).toBe('Crate');
    await second.assets.saveDocument(materialKind, stone, createMaterial('#ff0000'));
    await first.assets.reached(assertDefined(told.at(-1), 'the save').number);
    expect(first.assets.library(materialKind).documents.get(stone)?.color).toBe('#ff0000');

    // Settings applied: both load the texture again.
    await first.assets.setSettings(brick, { ...textureKind.create(), anisotropy: 8 });
    expect([...(await both()).reloads.at.keys()]).toEqual([brick]);
    expect(second.assets.byId(brick)?.settings).toMatchObject({ anisotropy: 8 });

    // An asset removed.
    await first.assets.remove(assertDefined(first.assets.byId(stone), 'the material').path);
    const left = await both();
    expect(left.manifest.assets.map((asset) => asset.id).sort()).toEqual([brick, crate.id].sort());
    expect(left.documents.get('material')?.size).toBe(0);

    for (const { assets, calls } of [first, second]) {
      expect(assets.store.getState().error).toBeNull();
      expect(calls.filter((name) => name === 'assets:list')).toHaveLength(1);
    }
    // What both show is what is on the disk.
    expect(await readFile(join(path, 'assets', 'textures', 'bricks', 'brick.png'), 'utf8')).toBe('pixels');
  });

  it('read a third opened later as they stand, whatever came before it', async () => {
    const { told, openWindow } = await studio();
    const first = await openWindow();
    await first.assets.createDocument(materialKind, 'Stone', createMaterial('#777777'), createAssetId());

    const late = await openWindow();
    expect(late.assets.store.getState().manifest).toEqual(first.assets.store.getState().manifest);

    await first.assets.createFolder('props');
    await late.assets.reached(assertDefined(told.at(-1), 'the folder').number);
    expect(shown(late)).toEqual(shown(first));
  });
});
