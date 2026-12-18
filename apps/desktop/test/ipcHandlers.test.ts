import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUILD_LAYOUT,
  CACHE_DIR,
  LAUNCH_SNAPSHOT_VERSION,
  LAYOUT_PREFERENCES_VERSION,
  PHYSICS_MATERIAL_ASSET_VERSION,
  PROJECT_FILE_NAME,
  assertDefined,
  createAssetId,
  createEmptyScene,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createPhysicsSettings,
  createPrefabDoc,
  createRenderingSettings,
  decodePrefab,
  decodeScene,
  jsonOf,
  prefabJsonOf,
  serializePrefab,
  serializeScene,
  type AssetManifest,
  type DeviceServerStatus,
  type ProjectContents,
  type ProjectFile,
  unwrap,
} from '@three-studio/core';
import { IPC_EVENTS, IPC_INVOKE, type SceneChange } from '@three-studio/host-api';
import type { BrowserWindow } from 'electron';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The handler table, driven.
 *
 * `ipc.ts` is the trust boundary, and it is the one file in the main process
 * that had no test at all. The guards in `core/guards.ts` are covered field by
 * field, and so is every function the handlers call — but nothing had ever
 * checked that a handler *reaches* a guard. `conformMaterial(material)` is one
 * argument inside one line; dropping it changes no type, breaks no test, and
 * turns the boundary off for that channel.
 *
 * Electron is why it went untested, so Electron is what is replaced: `ipcMain`
 * keeps the handlers instead of registering them, and the four other members
 * are the ones the handlers below actually touch. Nothing else is faked —
 * these run against a real project on disk, the real `session.ts`, and the
 * real writes.
 */

const stub = vi.hoisted(() => ({
  /** Where `preferences.ts` writes. A temporary directory, made below. */
  userData: '',
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  /** What `shell.showItemInFolder` was asked to show. */
  shown: [] as string[],
  /** The folder the next open dialog answers with; empty is a dismissed one. */
  picked: '',
}));

vi.mock('electron', () => ({
  // `isPackaged` true only so `announce` does not log. What it would have
  // counted is checked here by looking at who was sent to.
  app: {
    isPackaged: true,
    getPath: (): string => stub.userData,
    getAppPath: (): string => stub.userData,
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showOpenDialog: () =>
      Promise.resolve(
        stub.picked === '' ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [stub.picked] },
      ),
    showSaveDialog: () => Promise.resolve({ canceled: true, filePath: '' }),
    showMessageBox: () => Promise.resolve({ response: 0, checkboxChecked: false }),
  },
  ipcMain: {
    on: () => undefined,
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      stub.handlers.set(channel, handler);
    },
  },
  shell: {
    showItemInFolder: (path: string) => {
      stub.shown.push(path);
    },
    openPath: () => Promise.resolve(''),
  },
}));

const { registerIpcHandlers } = await import('../src/main/ipc');
const { DeviceServer } = await import('../src/main/devices/DeviceServer');
const { createProject, discoverScenes, readProject } = await import('../src/main/project');
const { adoptProject, noteScreenshot, releaseProject } = await import('../src/main/session');

/**
 * What the windows were sent and which scenes the table noted, in the order it
 * happened: a Save As has to note its window before any other hears of the copy.
 */
const timeline: unknown[][] = [];

/** An editor window, as `announce` uses one: an id, a mailbox, and a grave. */
function editorWindow(id: number, destroyed = false) {
  const told: { channel: string; payload: unknown }[] = [];
  return {
    told,
    isDestroyed: (): boolean => destroyed,
    webContents: {
      id,
      send: (channel: string, payload: unknown): void => {
        told.push({ channel, payload });
        timeline.push(['told', id, channel]);
      },
    },
  };
}

let windows: ReturnType<typeof editorWindow>[] = [];
let sceneOpenElsewhere = false;

/** A port nothing holds, below the range the system hands out to every other test's sockets. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const free = await new Promise<boolean>((resolve) => {
      const probe = createNetServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** The device server the handlers drive, on loopback, so a test wakes no firewall. */
let devices: InstanceType<typeof DeviceServer>;
const devicesFile = { path: '', contents: '' };

beforeAll(async () => {
  stub.userData = await mkdtemp(join(tmpdir(), 'studio-ipc-prefs-'));
  const templateRoot = await mkdtemp(join(tmpdir(), 'studio-ipc-template-'));
  await mkdir(join(templateRoot, 'web-template'), { recursive: true });
  await writeFile(join(templateRoot, 'web-template', 'index.html'), '<html></html>', 'utf8');
  await mkdir(join(templateRoot, 'device-client'), { recursive: true });
  await writeFile(join(templateRoot, 'device-client', 'client.js'), '// client', 'utf8');
  devicesFile.path = join(stub.userData, 'devices.json');
  devicesFile.contents = JSON.stringify({
    version: 1,
    port: await freePort(),
    token: 'abcdefghijKLMNOPQRST01',
    transport: 'http',
  });
  await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  devices = new DeviceServer({
    registries,
    settingsFile: devicesFile.path,
    certificateFile: join(stub.userData, 'device-certificate.json'),
    templateRoots: [templateRoot],
    listenHost: '127.0.0.1',
  });
  registerIpcHandlers({
    openEditor: () => undefined,
    switchScene: () => true,
    openSceneWindow: () => undefined,
    noteScene: (from, sceneId) => void timeline.push(['noted', from.id, sceneId]),
    isSceneOpenElsewhere: () => sceneOpenElsewhere,
    registries,
    editorWindows: () => windows as unknown as BrowserWindow[],
    devices,
  });
});

afterAll(async () => {
  await devices.stop();
});

beforeEach(() => {
  windows = [];
  timeline.length = 0;
  sceneOpenElsewhere = false;
  stub.picked = '';
  releaseProject();
});

/** A project with one scene, open, as every handler below assumes. */
async function project(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'studio-ipc-'));
  const root = (await createProject(registries, 'Races', parent)).summary.path;
  adoptProject(root);
  return root;
}

/** One call, as `ipcMain` would make it: the asking window, then the arguments. */
async function invoke<T>(channel: string, from: number, ...args: unknown[]): Promise<T> {
  const handler = stub.handlers.get(channel);
  if (!handler) throw new Error(`nothing is registered on ${channel}`);
  return (await handler(
    { sender: { id: from, isDestroyed: () => false, send: () => undefined } },
    ...args,
  )) as T;
}

describe('the table that is registered', () => {
  it('answers on every channel the bridge names, and on no other', () => {
    // `BridgeHandlers` makes the table total at compile time; this is the loop
    // that walks it. It reads each channel out of a second table by name and
    // asserts the result, so a group present in one and not the other would
    // register the channel `undefined` and fail nowhere.
    const named = Object.values(IPC_INVOKE)
      .flatMap((group) => Object.values(group))
      .sort();

    expect([...stub.handlers.keys()].sort()).toEqual(named);
  });
});

describe('the guards are reached, not merely written', () => {
  it('conforms a material on the way in, before it becomes a file', async () => {
    await project();

    const id = await invoke<string>(IPC_INVOKE.assets.createMaterial, 1, 'Brick', {
      ...createMaterial(),
      side: 'sideways',
      roughness: 'lots',
      trap: 1,
    });

    // Read back through the channel that reads the file, so what is checked is
    // what a scene will be given, not what the handler was handed.
    const written = assertDefined(
      (await invoke<Record<string, Record<string, unknown>>>(IPC_INVOKE.assets.readMaterials, 1))[id],
      'the material written',
    );
    // `side` is a closed union, so a member nobody declared falls back to the
    // factory's; `roughness` is a number and a string does not fit; and a field
    // the model does not name is dropped rather than carried into the file.
    expect(written['side']).toBe('front');
    expect(written['roughness']).toBe(0.75);
    expect(written).not.toHaveProperty('trap');
  });

  it('conforms it again on the way back out, which is a second call site', async () => {
    await project();
    const id = await invoke<string>(
      IPC_INVOKE.assets.createMaterial,
      1,
      'Brick',
      createMaterial(),
    );
    const manifest = await invoke<AssetManifest>(IPC_INVOKE.assets.list, 1);
    const entry = assertDefined(
      manifest.assets.find((asset) => asset.id === id),
      'the material in the manifest',
    );

    await invoke(IPC_INVOKE.assets.saveMaterial, 1, entry.path, {
      ...createMaterial('#ff0000'),
      wrap: 'sideways',
      trap: 1,
    });

    const written = assertDefined(
      (await invoke<Record<string, Record<string, unknown>>>(IPC_INVOKE.assets.readMaterials, 1))[id],
      'the material read back',
    );
    expect(written['color']).toBe('#ff0000');
    expect(written['wrap']).toBe(createMaterial().wrap);
    expect(written).not.toHaveProperty('trap');
  });

  it('writes a physics material only once it has been conformed', async () => {
    const root = await project();
    const path = 'assets/physics-materials/Ice.physics-material.json';
    const file = join(root, ...path.split('/'));
    const stored = async () => JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;

    const id = await invoke<string>(IPC_INVOKE.assets.createPhysicsMaterial, 1, 'Ice', {
      friction: 'slippery',
      restitutionCombine: 'sum',
    });
    expect(await stored()).toEqual({
      version: PHYSICS_MATERIAL_ASSET_VERSION,
      material: createPhysicsMaterial(),
    });
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8'))).toMatchObject({
      id,
      kind: 'physicsMaterial',
    });

    await invoke(IPC_INVOKE.assets.savePhysicsMaterial, 1, path, {
      friction: 0.05,
      restitutionCombine: 'sum',
      trap: 1,
    });
    expect((await stored())['material']).toEqual({ ...createPhysicsMaterial(), friction: 0.05 });

    await invoke(IPC_INVOKE.assets.createMaterial, 1, 'Brick', createMaterial());
    await expect(
      invoke(IPC_INVOKE.assets.savePhysicsMaterial, 1, 'assets/materials/Brick.material.json', {}),
    ).rejects.toThrow('is not a physics material asset');
  });

  it('conforms a settings patch, so `profiles: "oops"` does not mint four profiles', async () => {
    const root = await project();
    const before = Object.keys((await readProject(root)).settings.build.profiles);

    await invoke(IPC_INVOKE.project.updateSettings, 1, { build: { profiles: 'oops' } });

    // `Object.entries` walks a string one character at a time. Unconformed,
    // this wrote four profiles into `project.json` under the ids `0`…`3`, each
    // a copy of the model, and the Package dialog then offered them.
    const after = await readProject(root);
    expect(Object.keys(after.settings.build.profiles)).toEqual(before);
  });

  it('conforms a launch snapshot before a phone is served it', async () => {
    const root = await project();
    const [entry] = (await discoverScenes(root)).scenes;

    const status = await invoke<DeviceServerStatus>(IPC_INVOKE.devices.launch, 1, {
      version: LAUNCH_SNAPSHOT_VERSION,
      entry: {
        id: entry!.id,
        name: entry!.name,
        sceneJson: await readFile(join(root, entry!.path), 'utf8'),
      },
      materials: { stone: { ...createMaterial(), side: 'sideways', trap: 1 } },
      prefabs: {},
      rendering: createRenderingSettings(),
      physics: createPhysicsSettings(),
      loadingScene: null,
      trap: 1,
    });

    // Read back from the server, as a phone reads it: what is checked is what
    // a device is given, not what the handler was handed.
    const local = status.urls.find((url) => url.address === 'localhost')!.url;
    const manifest = `${local.replace('localhost', '127.0.0.1')}${BUILD_LAYOUT.manifest}`;
    const build = (await (await fetch(manifest)).json()) as {
      materials: Record<string, Record<string, unknown>>;
    };
    const stone = assertDefined(build.materials['stone'], 'the stone material');
    expect(stone['side']).toBe('front');
    expect(build.materials['stone']).not.toHaveProperty('trap');
  });

  it('serves the entry scene exactly as the window wrote it, and refuses a snapshot from before documents were text', async () => {
    const root = await project();
    const entry = assertDefined((await discoverScenes(root)).scenes[0], 'the project’s scene');
    // Compact, which no writer of ours produces for a file: re-encoded, it would
    // come out indented and key-sorted, and the bytes would say so. Read and
    // written again as JSON, not as a document, whose Maps `JSON.stringify` would
    // write as `{}`.
    const sceneJson = JSON.stringify(JSON.parse(await readFile(join(root, entry.path), 'utf8')));
    const snapshot = {
      version: LAUNCH_SNAPSHOT_VERSION,
      entry: { id: entry.id, name: entry.name, sceneJson },
      materials: {},
      physicsMaterials: {},
      prefabs: {},
      rendering: createRenderingSettings(),
      physics: createPhysicsSettings(),
      loadingScene: null,
    };

    const status = await invoke<DeviceServerStatus>(IPC_INVOKE.devices.launch, 1, snapshot);

    const local = assertDefined(
      status.urls.find((url) => url.address === 'localhost'),
      'the address of this computer',
    ).url.replace('localhost', '127.0.0.1');
    const manifestUrl = `${local}${BUILD_LAYOUT.manifest}`;
    const build = await (await fetch(manifestUrl)).json();
    const served = await (await fetch(new URL(build.scenes[0].path, manifestUrl))).text();
    expect(served).toBe(sceneJson);

    const before = { ...snapshot, version: 1, entry: { id: entry.id, name: entry.name, scene: {} } };
    await expect(invoke(IPC_INVOKE.devices.launch, 1, before)).rejects.toThrow('version 1');
  });

  it('takes a prefab as text, writes the codec’s bytes, and reads it back equal', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    // Written as a window writes a message: in the order the document was built.
    const sent = jsonOf(prefabJsonOf(registries, prefab));
    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');

    const id = await invoke<string>(IPC_INVOKE.assets.createPrefab, 1, 'Crate', sent, prefab.id);

    // The file is the codec's, key-sorted for a diff, whatever order it arrived in.
    const created = await readFile(file, 'utf8');
    expect(created).toBe(serializePrefab(registries, unwrap(decodePrefab(registries, sent, prefab.id), 'Prefab file')));
    expect(Object.keys(JSON.parse(created))).toEqual(Object.keys(JSON.parse(created)).sort());

    const renamed = { ...unwrap(decodePrefab(registries, sent, prefab.id), 'Prefab file'), name: 'Renamed' };
    await invoke(
      IPC_INVOKE.assets.savePrefab,
      1,
      'assets/prefabs/Crate.prefab.json',
      jsonOf(prefabJsonOf(registries, renamed)),
      prefab.id,
    );
    expect(await readFile(file, 'utf8')).toBe(serializePrefab(registries, renamed));

    const read = await invoke<Record<string, string>>(IPC_INVOKE.assets.readPrefabs, 1);
    expect(Object.keys(read)).toEqual([id]);
    expect(unwrap(decodePrefab(registries, assertDefined(read[id], 'the prefab read'), prefab.id), 'Prefab file')).toEqual(
      renamed,
    );
  });

  it('refuses a prefab that is not JSON, or sent under no asset id, and writes nothing', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);

    await expect(invoke(IPC_INVOKE.assets.createPrefab, 1, 'Crate', '{ not json', prefab.id)).rejects.toThrow(
      'is not JSON',
    );
    await expect(
      invoke(IPC_INVOKE.assets.createPrefab, 1, 'Crate', jsonOf(prefabJsonOf(registries, prefab)), ''),
    ).rejects.toThrow('asset id');
    await expect(readFile(join(root, 'assets', 'prefabs', 'Crate.prefab.json'), 'utf8')).rejects.toThrow();
  });

  /*
   * The script typings are generated by the window, which runs the registries
   * they describe, and written here: the one thing the main process takes is
   * text, and it writes it to one file of the open project.
   */
  it('writes the script typings a window sends, and refuses what is not text', async () => {
    const root = await project();
    const typings = join(root, CACHE_DIR, 'studio-runtime.d.ts');

    await invoke(IPC_INVOKE.scripts.writeTypings, 1, "declare module '@three-studio/runtime' {}\n");
    expect(await readFile(typings, 'utf8')).toBe("declare module '@three-studio/runtime' {}\n");

    await expect(invoke(IPC_INVOKE.scripts.writeTypings, 1, { text: 'declare const x: 1;' })).rejects.toThrow(
      'Script typings are text.',
    );
    expect(await readFile(typings, 'utf8')).toBe("declare module '@three-studio/runtime' {}\n");
  });

  /*
   * A prefab is an asset, and an asset's id is the one its sidecar holds. The
   * file used to say another: `createPrefabDoc` made one id for the document
   * and the sidecar a second, and nothing but the sidecar's was ever read. The
   * file holds none now, and the sidecar the one the window gave.
   */
  it('writes a prefab under the id it was made with, held by its sidecar alone', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);

    const id = await invoke<string>(IPC_INVOKE.assets.createPrefab, 1, 'Crate', jsonOf(prefabJsonOf(registries, prefab)), prefab.id);

    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    expect(id).toBe(prefab.id);
    expect(JSON.parse(await readFile(file, 'utf8'))).not.toHaveProperty('id');
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8')).id).toBe(id);
  });

  it('writes a prefab again under the id it was given, for the redo of an undone creation', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    const given = createAssetId();

    const id = await invoke<string>(IPC_INVOKE.assets.createPrefab, 1, 'Crate', jsonOf(prefabJsonOf(registries, prefab)), given);

    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    expect(id).toBe(given);
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8')).id).toBe(given);
  });

  /*
   * The window decodes each prefab itself, so that one this build refuses is
   * one it can name with why; the main process hands every file over as it is,
   * under its sidecar's id.
   */
  it('hands every prefab file over as it is, under its sidecar\'s id, refused or not', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const crates = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    const barrel = createMeshEntity('cylinder');
    const barrels = createPrefabDoc('Barrel', [barrel.entity], barrel.entity.id);
    for (const prefab of [crates, barrels]) {
      await invoke(IPC_INVOKE.assets.createPrefab, 1, prefab.name, jsonOf(prefabJsonOf(registries, prefab)), prefab.id);
    }
    // A file edited by hand, or written by a build before this one, with an id of its own.
    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    const edited = JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), id: 'a-name-from-the-past' });
    await writeFile(file, edited, 'utf8');

    const read = await invoke<Record<string, string>>(IPC_INVOKE.assets.readPrefabs, 1);

    expect(Object.keys(read).sort()).toEqual([barrels.id, crates.id].sort());
    expect(read[crates.id]).toBe(edited);
    expect(unwrap(decodePrefab(registries, assertDefined(read[barrels.id], 'the barrel read'), barrels.id), 'Prefab file').id).toBe(
      barrels.id,
    );
    expect(decodePrefab(registries, edited, crates.id).ok).toBe(false);
  });

  it('never lets a settings patch choose the token or the version', async () => {
    await invoke(IPC_INVOKE.devices.saveSettings, 1, {
      token: 'ZYXWVUTSRQPONMLKJIHGFEDCBA',
      version: 9,
      port: 70000,
    });

    // The token is the one secret a phone's link carries; a script that could
    // set it would hold a link it already knows.
    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);
  });

  it('lets a settings patch choose an address, and nothing that is not one', async () => {
    await invoke(IPC_INVOKE.devices.saveSettings, 1, { address: 'en0' });

    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);

    await invoke(IPC_INVOKE.devices.saveSettings, 1, { address: '192.168.1.42' });

    expect(JSON.parse(await readFile(devicesFile.path, 'utf8'))).toEqual({
      ...JSON.parse(devicesFile.contents),
      address: '192.168.1.42',
    });
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });

  it('lets a settings patch choose a transport this build serves, and no other', async () => {
    await invoke(IPC_INVOKE.devices.saveSettings, 1, { transport: 'gopher' });

    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);

    await invoke(IPC_INVOKE.devices.saveSettings, 1, { transport: 'https' });

    expect(JSON.parse(await readFile(devicesFile.path, 'utf8'))).toEqual({
      ...JSON.parse(devicesFile.contents),
      transport: 'https',
    });
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });

  it('lets a settings patch turn live reload on, and nothing that is not a boolean', async () => {
    await invoke(IPC_INVOKE.devices.saveSettings, 1, { liveReload: 'yes' });

    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);

    await invoke(IPC_INVOKE.devices.saveSettings, 1, { liveReload: true });

    expect(JSON.parse(await readFile(devicesFile.path, 'utf8'))).toEqual({
      ...JSON.parse(devicesFile.contents),
      liveReload: true,
    });
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });

  it('lets a settings patch change the launch options it names, and keeps the others', async () => {
    // A string is what a `null` field takes anywhere else at the boundary; a
    // cap has to be a number a project could choose.
    await invoke(IPC_INVOKE.devices.saveSettings, 1, { launchOptions: { maxPixelRatio: '2' } });

    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);

    const found = { ...JSON.parse(devicesFile.contents), launchOptions: { maxPixelRatio: 2, stats: true } };
    await writeFile(devicesFile.path, JSON.stringify(found), 'utf8');

    await invoke(IPC_INVOKE.devices.saveSettings, 1, { launchOptions: { forceWebGL: true } });

    expect(JSON.parse(await readFile(devicesFile.path, 'utf8'))).toEqual({
      ...found,
      launchOptions: { maxPixelRatio: 2, stats: true, forceWebGL: true },
    });
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });

  it('conforms layout preferences before they reach the file', async () => {
    await invoke(IPC_INVOKE.preferences.saveLayouts, 1, {
      version: LAYOUT_PREFERENCES_VERSION,
      working: 'not an object',
      templates: 'not a list',
      trap: 1,
    });

    const written = JSON.parse(
      await readFile(join(stub.userData, 'layouts.json'), 'utf8'),
    ) as Record<string, unknown>;
    // These are handed straight back to dockview on the next launch, so the
    // shapes it cannot read have to be gone before they are stored.
    expect(written['working']).toBeNull();
    expect(written['templates']).toEqual([]);
    expect(written).not.toHaveProperty('trap');
  });
});

describe('restarting a device', () => {
  it('names a device by its id, and nothing else', async () => {
    await expect(invoke(IPC_INVOKE.devices.restart, 1, '../x')).rejects.toThrow('Unknown device.');
    await expect(invoke(IPC_INVOKE.devices.restart, 1, { device: 'abc12345' })).rejects.toThrow(
      'Unknown device.',
    );
  });
});

describe('a device’s screenshot', () => {
  it('names a device by its id, and nothing else', async () => {
    await expect(invoke(IPC_INVOKE.devices.screenshot, 1, '../x')).rejects.toThrow(
      'Unknown device.',
    );
    await expect(invoke(IPC_INVOKE.devices.screenshot, 1, { device: 'abc12345' })).rejects.toThrow(
      'Unknown device.',
    );
  });

  it('is shown in the file manager only when this session saved it', async () => {
    stub.shown.length = 0;
    const saved = join(tmpdir(), 'Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png');

    await expect(invoke(IPC_INVOKE.devices.revealScreenshot, 1, saved)).rejects.toThrow(
      'That file was not saved by this session.',
    );
    await expect(invoke(IPC_INVOKE.devices.revealScreenshot, 1, { path: saved })).rejects.toThrow(
      'That file was not saved by this session.',
    );
    expect(stub.shown).toEqual([]);

    noteScreenshot(saved);
    await invoke(IPC_INVOKE.devices.revealScreenshot, 1, saved);
    expect(stub.shown).toEqual([saved]);
  });
});

describe('showing a file in the file manager', () => {
  it("shows a file of the project, a scene's as much as an asset's", async () => {
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;
    stub.shown.length = 0;

    await invoke(IPC_INVOKE.assets.revealInFileManager, 1, scene.path);

    expect(stub.shown).toEqual([join(root, scene.path)]);
  });

  it('says so when nothing is there, and shows nothing', async () => {
    // `showItemInFolder` answers nothing either way: a file moved away in the
    // Finder opened nothing and said nothing.
    await project();
    stub.shown.length = 0;

    await expect(
      invoke(IPC_INVOKE.assets.revealInFileManager, 1, 'scenes/gone.scene.json'),
    ).rejects.toThrow('There is no file at scenes/gone.scene.json');
    expect(stub.shown).toEqual([]);
  });

  it('reads a scene that is there, and names one that has gone', async () => {
    // Revert reads the window's own file back; a game moving on reads the next
    // scene's. Node's `ENOENT` and an absolute path told the person nothing.
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;

    const read = await invoke<string>(IPC_INVOKE.project.readScene, 1, scene.path);
    expect(unwrap(decodeScene(registries, read), 'Scene file').id).toBe(scene.id);
    await expect(invoke(IPC_INVOKE.project.readScene, 1, 'scenes/gone.scene.json')).rejects.toThrow(
      'There is no file at scenes/gone.scene.json',
    );
  });

  it('still refuses a path outside the project', async () => {
    await project();
    stub.shown.length = 0;

    await expect(invoke(IPC_INVOKE.assets.revealInFileManager, 1, '../outside')).rejects.toThrow(
      'outside the project',
    );
    expect(stub.shown).toEqual([]);
  });
});

describe('a new device link', () => {
  it('changes nothing in the file but the token', async () => {
    const found = JSON.parse(devicesFile.contents) as Record<string, unknown>;

    await invoke(IPC_INVOKE.devices.regenerateToken, 1);

    const written = JSON.parse(await readFile(devicesFile.path, 'utf8')) as Record<string, unknown>;
    expect(written['token']).not.toBe(found['token']);
    expect(written).toEqual({ ...found, token: written['token'] });
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });
});

describe('the refusals that exist only at the boundary', () => {
  it('will not delete a scene another window has open, and leaves the file', async () => {
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;
    sceneOpenElsewhere = true;

    await expect(invoke(IPC_INVOKE.project.deleteScene, 1, scene.id)).rejects.toThrow(
      'open in another window',
    );

    // The point of refusing early: the other window would have stayed open on
    // a file that was gone, and its next save would have written back a scene
    // the project no longer lists.
    await expect(stat(join(root, scene.path))).resolves.toBeDefined();
  });

  it('will not reveal a folder this session did not export to', async () => {
    await project();

    await expect(invoke(IPC_INVOKE.build.revealOutput, 1, tmpdir())).rejects.toThrow(
      'not produced by this session',
    );
  });

  it('keeps an output folder on this computer, and out of the project', async () => {
    // `project.json` is shared with the game, and the folder is a path on the
    // author's disk: their home folder, so usually their name.
    const root = await project();
    stub.picked = join(stub.userData, 'Races for the web');

    expect(await invoke(IPC_INVOKE.build.chooseOutputDir, 1, 'web')).toBe(stub.picked);
    expect(await invoke(IPC_INVOKE.build.outputDirs, 1)).toEqual({ web: stub.picked });
    expect(await readFile(join(root, PROJECT_FILE_NAME), 'utf8')).not.toContain('Races for the web');
  });
});

describe('what the other windows are told', () => {
  it('tells every other editor window, and never the one that asked', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2), editorWindow(3)];

    await invoke(IPC_INVOKE.project.createScene, 1, 'Boss');

    // The asker already has the answer as the call's return value; sending it
    // again would be a second render of a change it has already applied.
    expect(windows[0]!.told).toEqual([]);
    expect(windows[1]!.told.map((entry) => entry.channel)).toEqual([IPC_EVENTS.projectChanged]);
    expect(windows[2]!.told).toHaveLength(1);
  });

  it('skips a window that has been destroyed', async () => {
    await project();
    const gone = editorWindow(2, true);
    windows = [editorWindow(1), gone];

    await invoke(IPC_INVOKE.project.createScene, 1, 'Boss');

    expect(gone.told).toEqual([]);
  });

  it('notes the window a Save As moves onto the copy, before any other hears of it', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    const { scene } = await invoke<SceneChange>(
      IPC_INVOKE.project.createScene,
      1,
      'Copy',
      serializeScene(registries, createEmptyScene('Races')),
    );

    // Told first, window 2 could open the copy while the table says nobody
    // shows it, and build a second window onto the file window 1 is editing.
    expect(timeline).toEqual([
      ['noted', 1, scene.id],
      ['told', 2, IPC_EVENTS.projectChanged],
    ]);
  });

  it('notes no window for a new scene, which its own switch moves onto', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    await invoke(IPC_INVOKE.project.createScene, 1, 'Boss');

    expect(timeline).toEqual([['told', 2, IPC_EVENTS.projectChanged]]);
  });

  it('broadcasts the scene list even when only the settings changed', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    const returned = await invoke<ProjectFile>(IPC_INVOKE.project.updateSettings, 1, {
      loadingScene: 'splash',
    });

    // The two differ on purpose. The asker gets the file it changed; the others
    // hold a whole `ProjectContents`, so handing them the file alone would
    // leave them adopting an empty scene list.
    expect(returned).not.toHaveProperty('scenes');
    const payload = windows[1]!.told[0]!.payload as ProjectContents;
    expect(payload.project.settings.loadingScene).toBe('splash');
    expect(payload.scenes.length).toBeGreaterThan(0);
  });
});
