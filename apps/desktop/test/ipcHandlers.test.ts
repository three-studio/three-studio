import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSET_META_SUFFIX,
  ASSETS_DIR,
  BUILD_LAYOUT,
  CACHE_DIR,
  LAUNCH_SNAPSHOT_VERSION,
  PHYSICS_MATERIAL_ASSET_VERSION,
  PROJECT_FILE_NAME,
  assertDefined,
  createAssetId,
  createEmptyScene,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createPrefabDoc,
  decodePrefab,
  fixedId,
  decodeScene,
  jsonOf,
  prefabJsonOf,
  serializePrefab,
  serializeScene,
  formatDiagnostics,
  isRecord,
  type Decoder,
  type ProjectContents,
  unwrap,
  MATERIAL_ASSET_VERSION,
  materialKind,
  modelKind,
  textureKind,
} from '@three-studio/core';
import { CHANNELS, EVENTS } from '@three-studio/host-api';
import type { BrowserWindow } from 'electron';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngOf } from './png';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The handler table, driven.
 *
 * `ipc.ts` is the trust boundary. Each channel's decoders are covered on their
 * own, and so is every function the handlers call — what is checked here is
 * that the two ends meet: the table registered through `serveChannels`, which
 * decodes the arguments before a handler runs, and each reply read by the
 * decoder the window's client runs. A value a channel refuses is refused
 * before anything is written.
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
const { createAppData } = await import('../src/main/appData');
const { createAppSettings } = await import('../src/main/appSettings');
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
/** Three Studio's settings, where the server's port is. */
const settingsFile = { path: '', contents: '' };

beforeAll(async () => {
  stub.userData = await mkdtemp(join(tmpdir(), 'studio-ipc-prefs-'));
  const appData = createAppData(stub.userData, () => undefined);
  const templateRoot = await mkdtemp(join(tmpdir(), 'studio-ipc-template-'));
  await mkdir(join(templateRoot, 'web-template'), { recursive: true });
  await writeFile(join(templateRoot, 'web-template', 'index.html'), '<html></html>', 'utf8');
  await mkdir(join(templateRoot, 'device-client'), { recursive: true });
  await writeFile(join(templateRoot, 'device-client', 'client.js'), '// client', 'utf8');
  devicesFile.path = join(stub.userData, 'devices.json');
  devicesFile.contents = JSON.stringify({ version: 2, token: 'abcdefghijKLMNOPQRST01', screenshotFolders: {} });
  await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  settingsFile.path = join(stub.userData, 'settings.json');
  settingsFile.contents = JSON.stringify({ version: 1, settings: { 'devices.port': await freePort() } });
  await writeFile(settingsFile.path, settingsFile.contents, 'utf8');
  const appSettings = createAppSettings(appData, registries, () => undefined);
  devices = new DeviceServer({
    registries,
    appData,
    settings: appSettings,
    certificateFile: join(stub.userData, 'device-certificate.json'),
    templateRoots: [templateRoot],
    listenHost: '127.0.0.1',
  });
  registerIpcHandlers({
    openEditor: () => undefined,
    focusScene: (from, sceneId) => {
      timeline.push(['focused', from.id, sceneId]);
      return false;
    },
    switchScene: (from, sceneId) => {
      timeline.push(['claimed', from.id, sceneId]);
      return true;
    },
    openSceneWindow: () => undefined,
    noteScene: (from, sceneId) => void timeline.push(['noted', from.id, sceneId]),
    isSceneOpenElsewhere: () => sceneOpenElsewhere,
    registries,
    editorWindows: () => windows as unknown as BrowserWindow[],
    devices,
    appData,
    appSettings,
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

/**
 * One call, as a window makes it, through both ends: the arguments as `ipcMain`
 * hands them to what `serveChannels` registered, which decodes them, and the
 * reply through the decoder the window's client runs. The asking window first.
 */
async function invoke<R>(channel: { name: string; reply: Decoder<R> }, from: number, ...args: unknown[]): Promise<R> {
  const handler = stub.handlers.get(channel.name);
  if (!handler) throw new Error(`nothing is registered on ${channel.name}`);
  const reply = channel.reply(
    await handler({ sender: { id: from, isDestroyed: () => false, send: () => undefined } }, ...args),
    [],
  );
  if (!reply.ok) throw new Error(formatDiagnostics(`${channel.name}: reply refused`, reply.diagnostics));
  return reply.value;
}

describe('the table that is registered', () => {
  it('answers on every channel the bridge names, and on no other', () => {
    // `BridgeHandlers` makes the table total at compile time; this is the
    // registration that walks it, each channel once.
    const named = Object.values(CHANNELS)
      .flatMap((group) => Object.values(group).map((channel) => channel.name))
      .sort();

    expect([...stub.handlers.keys()].sort()).toEqual(named);
  });
});

describe('what a window sends is refused before anything is written', () => {
  /*
   * Each channel decodes its arguments before its handler runs. What a window
   * sends is whatever runs there — a project's own script can call the bridge —
   * and it lands in a file, so a value its decoder refuses is refused whole,
   * named, and nothing is written: neither filled from a factory nor dropped.
   */
  const refusal = (channel: { name: string }, ...faults: string[]) =>
    // Each fault a line of its own, in order, each named by how it starts.
    new RegExp(`^${channel.name}: arguments refused\\n${faults.map((fault) => fault.replace(/[[\]().]/g, '\\$&')).join('[^\\n]*\\n')}`);

  /*
   * A library document crosses as its file's text, and is read by its kind's
   * format here, with this process's registries, before anything is written:
   * one the format refuses rejects the call, each fault named.
   */
  const fileOf = (material: unknown, version = MATERIAL_ASSET_VERSION) => JSON.stringify({ version, material });
  const libraries = () => invoke(CHANNELS.assets.readLibraries, 1);

  it('refuses a material that is not one, and writes nothing', async () => {
    await project();

    await expect(
      invoke(
        CHANNELS.assets.createDocument,
        1,
        'material',
        'Brick',
        fileOf({ ...createMaterial(), side: 'sideways', trap: 1 }),
        createAssetId(),
      ),
    ).rejects.toThrow(/Material could not be written:\nmaterial\.side: expected one of/);
    await expect(invoke(CHANNELS.assets.createDocument, 1, 'texture', 'Brick', '{}', createAssetId())).rejects.toThrow(
      '"texture" is no asset kind with a library',
    );

    expect((await libraries())['material']).toEqual({});
  });

  it('refuses it again on the way back, which is a second call site, and leaves the file', async () => {
    await project();
    const id = await invoke(CHANNELS.assets.createDocument, 1, 'material', 'Brick', fileOf(createMaterial('#00ff00')), createAssetId());
    const manifest = await invoke(CHANNELS.assets.list, 1);
    const entry = assertDefined(
      manifest.assets.find((asset) => asset.id === id),
      'the material in the manifest',
    );

    await expect(
      invoke(CHANNELS.assets.saveDocument, 1, 'material', entry.path, fileOf({ ...createMaterial('#ff0000'), wrap: 'sideways' })),
    ).rejects.toThrow('material.wrap: expected one of');

    const format = assertDefined(materialKind.library, 'the material format');
    const text = assertDefined((await libraries())['material']?.[id], 'the material read back');
    expect(unwrap(format.read(registries, text, id), 'Material file').color).toBe('#00ff00');
  });

  it('writes a physics material only as one, and refuses what is not', async () => {
    const root = await project();
    const path = 'assets/physics-materials/Ice.physics-material.json';
    const file = join(root, ...path.split('/'));
    const stored = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'));
    const ice = (material: unknown) => fileOf(material, PHYSICS_MATERIAL_ASSET_VERSION);

    await expect(
      invoke(CHANNELS.assets.createDocument, 1, 'physicsMaterial', 'Ice', ice({ friction: 'slippery', restitutionCombine: 'sum' }), createAssetId()),
    ).rejects.toThrow('material.friction: expected a finite number');
    await expect(stat(file)).rejects.toThrow();

    const id = await invoke(CHANNELS.assets.createDocument, 1, 'physicsMaterial', 'Ice', ice(createPhysicsMaterial()), createAssetId());
    expect(await stored()).toEqual({ version: PHYSICS_MATERIAL_ASSET_VERSION, material: createPhysicsMaterial() });
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8'))).toMatchObject({ id, kind: 'physicsMaterial' });

    await expect(
      invoke(CHANNELS.assets.saveDocument, 1, 'physicsMaterial', path, ice({ ...createPhysicsMaterial(), friction: 0.05, trap: 1 })),
    ).rejects.toThrow('material.trap: is no field this build reads');
    await invoke(CHANNELS.assets.saveDocument, 1, 'physicsMaterial', path, ice({ ...createPhysicsMaterial(), friction: 0.05 }));
    expect(await stored()).toEqual({
      version: PHYSICS_MATERIAL_ASSET_VERSION,
      material: { ...createPhysicsMaterial(), friction: 0.05 },
    });

    await invoke(CHANNELS.assets.createDocument, 1, 'material', 'Brick', fileOf(createMaterial()), createAssetId());
    await expect(
      invoke(CHANNELS.assets.saveDocument, 1, 'physicsMaterial', 'assets/materials/Brick.material.json', ice(createPhysicsMaterial())),
    ).rejects.toThrow('is not a physics material asset');
  });

  it('writes the settings named, a default as no key, and keeps every other key as found', async () => {
    const root = await project();
    const file = join(root, PROJECT_FILE_NAME);
    const written: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isRecord(written)) throw new Error('no project');
    await writeFile(file, JSON.stringify({ ...written, settings: { 'weather.wind': { speed: 3 }, 'rendering.shadows': false } }, null, 2));

    const saved = await invoke(CHANNELS.project.setSettings, 1, { 'rendering.exposure': 1.5, 'rendering.shadows': true });

    expect(saved.settings).toEqual({ 'weather.wind': { speed: 3 }, 'rendering.exposure': 1.5 });
    expect((await readProject(root)).settings).toEqual(saved.settings);
  });

  it('applies an asset’s settings as its sidecar’s kind reads them, and answers its entry', async () => {
    const root = await project();
    const file = join(root, ASSETS_DIR, 'brick.png');
    await writeFile(file, pngOf());
    const entry = assertDefined((await invoke(CHANNELS.assets.list, 1)).assets[0], 'the scanned texture');
    const sidecar = `${file}${ASSET_META_SUFFIX}`;
    const before = await readFile(sidecar, 'utf8');

    // The kind is the sidecar's: a model's settings sent for a `.png` are refused, named.
    await expect(invoke(CHANNELS.assets.setSettings, 1, entry.path, modelKind.create())).rejects.toThrow(
      /settings\.kind: expected "texture", found "model"/,
    );
    expect(await readFile(sidecar, 'utf8')).toBe(before);

    const applied = await invoke(CHANNELS.assets.setSettings, 1, entry.path, { ...textureKind.create(), anisotropy: 8 });
    expect(applied).toMatchObject({ id: entry.id, path: entry.path, settings: { kind: 'texture', anisotropy: 8 } });
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toMatchObject({ id: entry.id, settings: { anisotropy: 8 } });
  });

  it('refuses a settings change naming no project setting, or a value its setting refuses, and leaves project.json', async () => {
    const root = await project();
    const before = await readFile(join(root, PROJECT_FILE_NAME), 'utf8');

    await expect(invoke(CHANNELS.project.setSettings, 1, { evil: 1, 'rendering.shadows': false })).rejects.toThrow(
      'Project settings\nevil: is no project setting this build registers',
    );
    await expect(
      invoke(CHANNELS.project.setSettings, 1, { 'physics.layers': [{ id: 'default', name: 'Default', ignores: [] }, { id: 'x', name: 3, ignores: [] }] }),
    ).rejects.toThrow('physics.layers.1.name: expected a string, found 3');
    // `Object.entries` walks a string one character at a time: unchecked, this
    // once wrote four profiles into `project.json` under the ids `0`…`3`.
    await expect(invoke(CHANNELS.project.setSettings, 1, { 'build.profiles': 'oops' })).rejects.toThrow(
      'build.profiles: expected an array',
    );
    await expect(invoke(CHANNELS.project.setSettings, 1, 'oops')).rejects.toThrow(
      refusal(CHANNELS.project.setSettings, '[0]: expected an object of settings'),
    );

    expect(await readFile(join(root, PROJECT_FILE_NAME), 'utf8')).toBe(before);
  });

  it('refuses a launch snapshot with a material that is not one, before a phone is served anything', async () => {
    const root = await project();
    const entry = assertDefined((await discoverScenes(root)).scenes[0], 'the project’s scene');

    await expect(
      invoke(CHANNELS.devices.launch, 1, {
        version: LAUNCH_SNAPSHOT_VERSION,
        entry: { id: entry.id, name: entry.name, sceneJson: await readFile(join(root, entry.path), 'utf8') },
        materials: { stone: { ...createMaterial(), side: 'sideways' } },
        physicsMaterials: {},
        prefabs: {},
        settings: {},
      }),
    ).rejects.toThrow(refusal(CHANNELS.devices.launch, '[0].materials.stone.side: expected one of'));
    expect((await invoke(CHANNELS.devices.status, 1)).launch).toBeNull();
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
      settings: {},
    };

    const status = assertDefined(await invoke(CHANNELS.devices.launch, 1, snapshot), 'the launch');

    const local = assertDefined(
      status.urls.find((url) => url.address === 'localhost'),
      'the address of this computer',
    ).url.replace('localhost', '127.0.0.1');
    const manifestUrl = `${local}${BUILD_LAYOUT.manifest}`;
    const build = await (await fetch(manifestUrl)).json();
    const served = await (await fetch(new URL(build.scenes[0].path, manifestUrl))).text();
    expect(served).toBe(sceneJson);

    const before = { ...snapshot, version: 1, entry: { id: entry.id, name: entry.name, scene: {} } };
    await expect(invoke(CHANNELS.devices.launch, 1, before)).rejects.toThrow(
      refusal(CHANNELS.devices.launch, '[0].version: written in format 1'),
    );
  });

  it('takes a prefab as text, writes the codec’s bytes, and reads it back equal', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    // Written as a window writes a message: in the order the document was built.
    const sent = jsonOf(prefabJsonOf(registries, prefab));
    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');

    const id = await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', sent, prefab.id);

    // The file is the codec's, key-sorted for a diff, whatever order it arrived in.
    const created = await readFile(file, 'utf8');
    expect(created).toBe(serializePrefab(registries, unwrap(decodePrefab(registries, sent, prefab.id), 'Prefab file')));
    expect(Object.keys(JSON.parse(created))).toEqual(Object.keys(JSON.parse(created)).sort());

    const renamed = { ...unwrap(decodePrefab(registries, sent, prefab.id), 'Prefab file'), name: 'Renamed' };
    await invoke(
      CHANNELS.assets.saveDocument,
      1,
      'prefab',
      'assets/prefabs/Crate.prefab.json',
      jsonOf(prefabJsonOf(registries, renamed)),
    );
    expect(await readFile(file, 'utf8')).toBe(serializePrefab(registries, renamed));

    const read = (await libraries())['prefab'] ?? {};
    expect(Object.keys(read)).toEqual([id]);
    expect(unwrap(decodePrefab(registries, assertDefined(read[id], 'the prefab read'), prefab.id), 'Prefab file')).toEqual(
      renamed,
    );
  });

  it('refuses a prefab that is not JSON, or sent under no asset id, and writes nothing', async () => {
    const root = await project();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);

    await expect(invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', '{ not json', prefab.id)).rejects.toThrow(
      'is not JSON',
    );
    await expect(
      invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', jsonOf(prefabJsonOf(registries, prefab)), ''),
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

    await invoke(CHANNELS.scripts.writeTypings, 1, "declare module '@three-studio/runtime' {}\n");
    expect(await readFile(typings, 'utf8')).toBe("declare module '@three-studio/runtime' {}\n");

    await expect(invoke(CHANNELS.scripts.writeTypings, 1, { text: 'declare const x: 1;' })).rejects.toThrow(
      refusal(CHANNELS.scripts.writeTypings, '[0]: expected a string'),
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

    const id = await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', jsonOf(prefabJsonOf(registries, prefab)), prefab.id);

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

    const id = await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', jsonOf(prefabJsonOf(registries, prefab)), given);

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
      await invoke(CHANNELS.assets.createDocument, 1, 'prefab', prefab.name, jsonOf(prefabJsonOf(registries, prefab)), prefab.id);
    }
    // A file edited by hand, or written by a build before this one, with an id of its own.
    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    const edited = JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), id: 'a-name-from-the-past' });
    await writeFile(file, edited, 'utf8');

    const read = (await libraries())['prefab'] ?? {};

    expect(Object.keys(read).sort()).toEqual([barrels.id, crates.id].sort());
    expect(read[crates.id]).toBe(edited);
    expect(unwrap(decodePrefab(registries, assertDefined(read[barrels.id], 'the barrel read'), barrels.id), 'Prefab file').id).toBe(
      barrels.id,
    );
    expect(decodePrefab(registries, edited, crates.id).ok).toBe(false);
  });

  it('never lets a window choose the token: it is no setting, and nothing is written', async () => {
    // The token is the one secret a phone's link carries; a script that could
    // set it would hold a link it already knows.
    await expect(
      invoke(CHANNELS.settings.setApplication, 1, { 'devices.token': 'ZYXWVUTSRQPONMLKJIHGFEDCBA', 'devices.port': 70000 }),
    ).rejects.toThrow(/devices\.token: is no application setting this build registers[\s\S]*devices\.port: must be a whole number from 1 to 65535/);
    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);
    expect(await readFile(settingsFile.path, 'utf8')).toBe(settingsFile.contents);
  });

  it('lets a window choose an address, a transport and live reload, as settings', async () => {
    await invoke(CHANNELS.settings.setApplication, 1, {
      'devices.address': '192.168.1.42',
      'devices.transport': 'https',
      'devices.liveReload': true,
    });

    expect(JSON.parse(await readFile(settingsFile.path, 'utf8')).settings).toEqual({
      ...JSON.parse(settingsFile.contents).settings,
      'devices.address': '192.168.1.42',
      'devices.transport': 'https',
      'devices.liveReload': true,
    });
    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);
    // Put back, so that every other test here finds the settings it was given.
    await invoke(CHANNELS.settings.setApplication, 1, { 'devices.address': '', 'devices.transport': 'http', 'devices.liveReload': false });
  });

  it('refuses layout preferences dockview could not read back, and writes nothing', async () => {
    const file = join(stub.userData, 'layouts.json');
    const before = await readFile(file, 'utf8').catch(() => null);

    await expect(
      invoke(CHANNELS.preferences.saveLayouts, 1, {
        working: null,
        templates: 'not a list',
        trap: 1,
      }),
    ).rejects.toThrow(
      refusal(CHANNELS.preferences.saveLayouts, '[0].templates: expected a list', '[0].trap: is no field this build reads'),
    );
    expect(await readFile(file, 'utf8').catch(() => null)).toBe(before);
  });
});

describe('restarting a device', () => {
  it('names a device by its id, and nothing else', async () => {
    await expect(invoke(CHANNELS.devices.restart, 1, '../x')).rejects.toThrow(
      'devices:restart: arguments refused\n[0]: expected a device id, found "../x"',
    );
    await expect(invoke(CHANNELS.devices.restart, 1, { device: 'abc12345' })).rejects.toThrow(
      'devices:restart: arguments refused',
    );
  });
});

describe('a device’s screenshot', () => {
  it('names a device by its id, and nothing else', async () => {
    await expect(invoke(CHANNELS.devices.screenshot, 1, '../x')).rejects.toThrow(
      'devices:screenshot: arguments refused\n[0]: expected a device id, found "../x"',
    );
    await expect(invoke(CHANNELS.devices.screenshot, 1, { device: 'abc12345' })).rejects.toThrow(
      'devices:screenshot: arguments refused',
    );
  });

  it('is shown in the file manager only when this session saved it', async () => {
    stub.shown.length = 0;
    const saved = join(tmpdir(), 'Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png');

    await expect(invoke(CHANNELS.devices.revealScreenshot, 1, saved)).rejects.toThrow(
      'That file was not saved by this session.',
    );
    await expect(invoke(CHANNELS.devices.revealScreenshot, 1, { path: saved })).rejects.toThrow(
      'devices:revealScreenshot: arguments refused',
    );
    expect(stub.shown).toEqual([]);

    noteScreenshot(saved);
    await invoke(CHANNELS.devices.revealScreenshot, 1, saved);
    expect(stub.shown).toEqual([saved]);
  });
});

describe('showing a file in the file manager', () => {
  it("shows a file of the project, a scene's as much as an asset's", async () => {
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;
    stub.shown.length = 0;

    await invoke(CHANNELS.assets.revealInFileManager, 1, scene.path);

    expect(stub.shown).toEqual([join(root, scene.path)]);
  });

  it('says so when nothing is there, and shows nothing', async () => {
    // `showItemInFolder` answers nothing either way: a file moved away in the
    // Finder opened nothing and said nothing.
    await project();
    stub.shown.length = 0;

    await expect(
      invoke(CHANNELS.assets.revealInFileManager, 1, 'scenes/gone.scene.json'),
    ).rejects.toThrow('There is no file at scenes/gone.scene.json');
    expect(stub.shown).toEqual([]);
  });

  it('reads a scene that is there, and names one that has gone', async () => {
    // Revert reads the window's own file back; a game moving on reads the next
    // scene's. Node's `ENOENT` and an absolute path told the person nothing.
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;

    const read = await invoke(CHANNELS.project.readScene, 1, scene.path);
    expect(unwrap(decodeScene(registries, read), 'Scene file').id).toBe(scene.id);
    await expect(invoke(CHANNELS.project.readScene, 1, 'scenes/gone.scene.json')).rejects.toThrow(
      'There is no file at scenes/gone.scene.json',
    );
  });

  it('still refuses a path outside the project', async () => {
    await project();
    stub.shown.length = 0;

    await expect(invoke(CHANNELS.assets.revealInFileManager, 1, '../outside')).rejects.toThrow(
      'outside the project',
    );
    expect(stub.shown).toEqual([]);
  });
});

describe('a new device link', () => {
  it('changes nothing in the file but the token', async () => {
    const found: unknown = JSON.parse(devicesFile.contents);

    await invoke(CHANNELS.devices.regenerateToken, 1);

    const written: unknown = JSON.parse(await readFile(devicesFile.path, 'utf8'));
    expect(written).toEqual({ version: 2, token: expect.any(String), screenshotFolders: {} });
    expect(written).not.toEqual(found);
    // Put back, so that every other test here finds the file it was given.
    await writeFile(devicesFile.path, devicesFile.contents, 'utf8');
  });
});

describe('the refusals that exist only at the boundary', () => {
  it('will not delete a scene another window has open, and leaves the file', async () => {
    const root = await project();
    const scene = (await discoverScenes(root)).scenes[0]!;
    sceneOpenElsewhere = true;

    await expect(invoke(CHANNELS.project.deleteScene, 1, scene.id)).rejects.toThrow(
      'open in another window',
    );

    // The point of refusing early: the other window would have stayed open on
    // a file that was gone, and its next save would have written back a scene
    // the project no longer lists.
    await expect(stat(join(root, scene.path))).resolves.toBeDefined();
  });

  it('will not reveal a folder this session did not export to', async () => {
    await project();

    await expect(invoke(CHANNELS.build.revealOutput, 1, tmpdir())).rejects.toThrow(
      'not produced by this session',
    );
  });

  it('keeps an output folder on this computer, and out of the project', async () => {
    // `project.json` is shared with the game, and the folder is a path on the
    // author's disk: their home folder, so usually their name.
    const root = await project();
    stub.picked = join(stub.userData, 'Races for the web');

    expect(await invoke(CHANNELS.build.chooseOutputDir, 1, 'web')).toBe(stub.picked);
    expect(await invoke(CHANNELS.build.outputDirs, 1)).toEqual({ web: stub.picked });
    expect(await readFile(join(root, PROJECT_FILE_NAME), 'utf8')).not.toContain('Races for the web');
  });
});

describe('what the other windows are told', () => {
  it('tells every other editor window, and never the one that asked', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2), editorWindow(3)];

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    // The asker already has the answer as the call's return value; sending it
    // again would be a second render of a change it has already applied.
    expect(windows[0]!.told).toEqual([]);
    expect(windows[1]!.told.map((entry) => entry.channel)).toEqual([EVENTS.projectChanged.name]);
    expect(windows[2]!.told).toHaveLength(1);
  });

  it('skips a window that has been destroyed', async () => {
    await project();
    const gone = editorWindow(2, true);
    windows = [editorWindow(1), gone];

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    expect(gone.told).toEqual([]);
  });

  it('notes the window a Save As moves onto the copy, before any other hears of it', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    const { scene } = await invoke(
      CHANNELS.project.createScene,
      1,
      'Copy',
      serializeScene(registries, createEmptyScene('Races')),
    );

    // Told first, window 2 could open the copy while the table says nobody
    // shows it, and build a second window onto the file window 1 is editing.
    expect(timeline).toEqual([
      ['noted', 1, scene.id],
      ['told', 2, EVENTS.projectChanged.name],
    ]);
  });

  it('asks the windows, then claims the scene, for the window asking: nothing is reloaded', async () => {
    const boss = fixedId('scene', 'boss');

    expect(await invoke(CHANNELS.project.focusScene, 1, boss)).toBe(false);
    expect(await invoke(CHANNELS.project.switchScene, 1, boss)).toBe(true);

    expect(timeline).toEqual([
      ['focused', 1, boss],
      ['claimed', 1, boss],
    ]);
  });

  it('refuses to focus or claim what is not a scene id, before the windows hear of it', async () => {
    await expect(invoke(CHANNELS.project.focusScene, 1, 42)).rejects.toThrow(/^project:focusScene: arguments refused/);
    await expect(invoke(CHANNELS.project.switchScene, 1, 42)).rejects.toThrow(/^project:switchScene: arguments refused/);
    expect(timeline).toEqual([]);
  });

  it('notes no window for a new scene, which its own switch moves onto', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    expect(timeline).toEqual([['told', 2, EVENTS.projectChanged.name]]);
  });

  it('broadcasts the scene list even when only the settings changed', async () => {
    await project();
    windows = [editorWindow(1), editorWindow(2)];

    const returned = await invoke(CHANNELS.project.setSettings, 1, { 'scenes.loading': 'splash' });

    // The two differ on purpose. The asker gets the file it changed; the others
    // hold a whole `ProjectContents`, so handing them the file alone would
    // leave them adopting an empty scene list.
    expect(returned).not.toHaveProperty('scenes');
    const payload = windows[1]!.told[0]!.payload as ProjectContents;
    expect(payload.project.settings['scenes.loading']).toBe('splash');
    expect(payload.scenes.length).toBeGreaterThan(0);
  });
});
