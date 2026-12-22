import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  unwrap,
  MATERIAL_ASSET_VERSION,
  materialKind,
  modelKind,
  textureKind,
} from '@three-studio/core';
import { CHANNELS, EVENTS, SCRIPT_CHANNELS, contributedName, serveChannels, type HostHandle } from '@three-studio/host-api';
import { createProject } from '@three-studio/project';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createAppData } from '../src/main/appData';
import { createAppSettings } from '../src/main/appSettings';
import { serveContributed } from '../src/main/backend';
import { DeviceServer } from '../src/main/devices/DeviceServer';
import { createHandlers, type CallEvent, type IpcDeps } from '../src/main/ipc';
import { createSession, type Session } from '../src/main/session';
import type { Sender } from '../src/main/windows';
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
 * Electron is why it went untested, so the handlers name none of it: the window
 * table is what they are given, and a plain one stands in for it here. Nothing
 * else is faked — these run against a real project on disk, a real session and
 * a real device server, and the real writes.
 */

/** An editor window as the handlers see one: an id, a mailbox, and a grave. */
interface FakeEditor extends Sender {
  readonly told: { readonly channel: string; readonly payload: unknown }[];
}

/**
 * The window table, standing in for Electron's: it answers as it is set to, and
 * notes what it is asked in the order it happens — a Save As has to note its
 * window before any other hears of the copy.
 */
function windowTable() {
  const timeline: unknown[][] = [];
  const shown: string[] = [];
  const editors: FakeEditor[] = [];
  const answers: {
    /** What the next picker answers with; nothing for one dismissed. */
    picked: readonly string[];
    /** Whether another window has the scene. */
    sceneOpenElsewhere: boolean;
    /** The project the asking window was built for; `null` for the launcher, or a window that has gone. */
    project: string | null;
  } = { picked: [], sceneOpenElsewhere: false, project: null };
  const windows: IpcDeps['windows'] = {
    openEditor: () => Promise.resolve(null),
    openSceneWindow: () => null,
    focusScene: (from, sceneId) => {
      timeline.push(['focused', from, sceneId]);
      return false;
    },
    switchScene: (from, sceneId) => {
      timeline.push(['claimed', from, sceneId]);
      return true;
    },
    noteScene: (from, sceneId) => void timeline.push(['noted', from, sceneId]),
    isSceneOpenElsewhere: () => answers.sceneOpenElsewhere,
    editorContents: () => editors,
    projectOf: () => answers.project,
    pickPaths: () => Promise.resolve(answers.picked),
    pickSavePath: () => Promise.resolve(null),
    ask: () => Promise.resolve(0),
    showItemInFolder: (path) => void shown.push(path),
    openPath: (path) => void shown.push(path),
  };
  const openEditor = (id: number, destroyed = false): FakeEditor => {
    const told: FakeEditor['told'] = [];
    const editor: FakeEditor = {
      id,
      told,
      isDestroyed: () => destroyed,
      send: (channel, payload) => {
        told.push({ channel, payload });
        timeline.push(['told', id, channel]);
      },
    };
    editors.push(editor);
    return editor;
  };
  return { windows, timeline, shown, answers, openEditor };
}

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

/** A file of the app's data, written as a run before this one left it. */
async function appFile(userData: string, name: string, content: unknown): Promise<{ path: string; contents: string }> {
  const file = { path: join(userData, name), contents: JSON.stringify(content) };
  await writeFile(file.path, file.contents, 'utf8');
  return file;
}

/** Where the device server finds a player and a client, neither of them built. */
async function templates(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-ipc-template-'));
  for (const [folder, name, text] of [
    ['web-template', 'index.html', '<html><head><title>Player</title></head></html>'],
    ['device-client', 'client.js', '// client'],
  ] as const) {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, name), text, 'utf8');
  }
  return root;
}

/**
 * The handlers as the main's root makes them, for one test, over a project with
 * one scene, open, as nearly every one of them assumes.
 */
async function desk() {
  const userData = await mkdtemp(join(tmpdir(), 'studio-ipc-prefs-'));
  const devicesFile = await appFile(userData, 'devices.json', { version: 2, token: 'abcdefghijKLMNOPQRST01', screenshotFolders: {} });
  const settingsFile = await appFile(userData, 'settings.json', { version: 1, settings: { 'devices.port': await freePort() } });
  const appData = createAppData(userData, () => undefined);
  const appSettings = createAppSettings(appData, registries, () => undefined);
  const playerRoots = [await templates()];
  // On loopback, so a test wakes no firewall.
  const devices = new DeviceServer({
    registries,
    appData,
    settings: appSettings,
    certificateFile: join(userData, 'device-certificate.json'),
    templateRoots: playerRoots,
    listenHost: '127.0.0.1',
  });
  onTestFinished(async () => {
    await devices.stop();
  });

  const session = createSession({ registries, playerRoots, onAssetsChanged: () => undefined });
  const table = windowTable();
  const served = new Map<string, HostHandle<CallEvent>>();
  serveChannels(
    createHandlers({ registries, session, windows: table.windows, devices, appData, appSettings, trace: () => undefined }),
    (name, handle) => served.set(name, handle),
  );
  serveContributed(registries, { project: () => session.requireProject() }, (name, handle) => served.set(name, handle));

  /**
   * One call, as a window makes it, through both ends: the arguments as `ipcMain`
   * hands them to what `serveChannels` registered, which decodes them, and the
   * reply through the decoder the window's client runs. The asking window first.
   * A contributed channel is reached by its id, behind the prefix the preload adds.
   */
  const invoke = async <R>(channel: { name: string; reply: Decoder<R> }, from: number, ...args: unknown[]): Promise<R> => {
    const handle = assertDefined(served.get(channel.name) ?? served.get(contributedName(channel.name)), `a handler on ${channel.name}`);
    const reply = channel.reply(await handle({ sender: { id: from, isDestroyed: () => false, send: () => undefined } }, args), []);
    if (!reply.ok) throw new Error(formatDiagnostics(`${channel.name}: reply refused`, reply.diagnostics));
    return reply.value;
  };

  const { path: root } = await session.create('Races', await mkdtemp(join(tmpdir(), 'studio-ipc-')));
  table.answers.project = root;
  return { root, invoke, served, session, userData, devicesFile, settingsFile, ...table };
}

/** The one scene the desk's project starts with. */
async function firstScene(session: Session) {
  return assertDefined((await session.requireProject().load(null)).scenes[0], 'the project’s scene');
}

describe('the table that is registered', () => {
  it('answers on every channel the bridge names, and on no other', async () => {
    // `BridgeHandlers` makes the kernel's table total at compile time; this is
    // the registration that walks it, each channel once, then what the backend's
    // activation contributes, each behind the prefix.
    const { served } = await desk();
    const named = Object.values(CHANNELS).flatMap((group) => Object.values(group).map((channel) => channel.name));
    const contributed = registries.channels.values().map(({ id }) => contributedName(id));

    expect([...served.keys()].sort()).toEqual([...named, ...contributed].sort());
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

  it('refuses a material that is not one, and writes nothing', async () => {
    const { invoke } = await desk();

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

    expect((await invoke(CHANNELS.assets.list, 1)).documents).toEqual({});
  });

  it('refuses it again on the way back, which is a second call site, and leaves the file', async () => {
    const { invoke } = await desk();
    const id = createAssetId();
    await invoke(CHANNELS.assets.createDocument, 1, 'material', 'Brick', fileOf(createMaterial('#00ff00')), id);
    const { manifest } = await invoke(CHANNELS.assets.list, 1);
    const entry = assertDefined(
      manifest.assets.find((asset) => asset.id === id),
      'the material in the manifest',
    );

    await expect(
      invoke(CHANNELS.assets.saveDocument, 1, 'material', entry.path, fileOf({ ...createMaterial('#ff0000'), wrap: 'sideways' })),
    ).rejects.toThrow('material.wrap: expected one of');

    const format = assertDefined(materialKind.library, 'the material format');
    const text = assertDefined((await invoke(CHANNELS.assets.list, 1)).documents['material']?.[id], 'the material read back');
    expect(unwrap(format.read(registries, text, id), 'Material file').color).toBe('#00ff00');
  });

  it('writes a physics material only as one, and refuses what is not', async () => {
    const { root, invoke } = await desk();
    const path = 'assets/physics-materials/Ice.physics-material.json';
    const file = join(root, ...path.split('/'));
    const stored = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'));
    const ice = (material: unknown) => fileOf(material, PHYSICS_MATERIAL_ASSET_VERSION);

    await expect(
      invoke(CHANNELS.assets.createDocument, 1, 'physicsMaterial', 'Ice', ice({ friction: 'slippery', restitutionCombine: 'sum' }), createAssetId()),
    ).rejects.toThrow('material.friction: expected a finite number');
    await expect(stat(file)).rejects.toThrow();

    const id = createAssetId();
    await invoke(CHANNELS.assets.createDocument, 1, 'physicsMaterial', 'Ice', ice(createPhysicsMaterial()), id);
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
    const { root, invoke, session } = await desk();
    const file = join(root, PROJECT_FILE_NAME);
    const written: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isRecord(written)) throw new Error('no project');
    await writeFile(file, JSON.stringify({ ...written, settings: { 'weather.wind': { speed: 3 }, 'rendering.shadows': false } }, null, 2));

    const saved = await invoke(CHANNELS.project.setSettings, 1, { 'rendering.exposure': 1.5, 'rendering.shadows': true });

    expect(saved.settings).toEqual({ 'weather.wind': { speed: 3 }, 'rendering.exposure': 1.5 });
    expect((await session.requireProject().load(null)).project.settings).toEqual(saved.settings);
  });

  it('applies an asset’s settings as its sidecar’s kind reads them', async () => {
    const { root, invoke } = await desk();
    const file = join(root, ASSETS_DIR, 'brick.png');
    await writeFile(file, pngOf());
    const entry = assertDefined((await invoke(CHANNELS.assets.list, 1)).manifest.assets[0], 'the scanned texture');
    const sidecar = `${file}${ASSET_META_SUFFIX}`;
    const before = await readFile(sidecar, 'utf8');

    // The kind is the sidecar's: a model's settings sent for a `.png` are refused, named.
    await expect(invoke(CHANNELS.assets.setSettings, 1, entry.path, modelKind.create())).rejects.toThrow(
      /settings\.kind: expected "texture", found "model"/,
    );
    expect(await readFile(sidecar, 'utf8')).toBe(before);

    const number = await invoke(CHANNELS.assets.setSettings, 1, entry.path, { ...textureKind.create(), anisotropy: 8 });
    const after = await invoke(CHANNELS.assets.list, 1);
    expect(after.number).toBe(number);
    expect(after.manifest.assets).toMatchObject([{ id: entry.id, path: entry.path, settings: { kind: 'texture', anisotropy: 8 } }]);
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toMatchObject({ id: entry.id, settings: { anisotropy: 8 } });
  });

  it('refuses a settings change naming no project setting, or a value its setting refuses, and leaves project.json', async () => {
    const { root, invoke } = await desk();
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
    const { root, invoke, session } = await desk();
    const entry = await firstScene(session);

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
    const { root, invoke, session } = await desk();
    const entry = await firstScene(session);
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
    const { root, invoke } = await desk();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    // Written as a window writes a message: in the order the document was built.
    const sent = jsonOf(prefabJsonOf(registries, prefab));
    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');

    await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', sent, prefab.id);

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

    const read = (await invoke(CHANNELS.assets.list, 1)).documents['prefab'] ?? {};
    expect(Object.keys(read)).toEqual([prefab.id]);
    expect(unwrap(decodePrefab(registries, assertDefined(read[prefab.id], 'the prefab read'), prefab.id), 'Prefab file')).toEqual(
      renamed,
    );
  });

  it('refuses a prefab that is not JSON, or sent under no asset id, and writes nothing', async () => {
    const { root, invoke } = await desk();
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
    const { root, invoke } = await desk();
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
    const { root, invoke } = await desk();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);

    await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', jsonOf(prefabJsonOf(registries, prefab)), prefab.id);

    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    expect(JSON.parse(await readFile(file, 'utf8'))).not.toHaveProperty('id');
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8')).id).toBe(prefab.id);
  });

  it('writes a prefab again under the id it was given, for the redo of an undone creation', async () => {
    const { root, invoke } = await desk();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    const given = createAssetId();

    await invoke(CHANNELS.assets.createDocument, 1, 'prefab', 'Crate', jsonOf(prefabJsonOf(registries, prefab)), given);

    const file = join(root, 'assets', 'prefabs', 'Crate.prefab.json');
    expect(JSON.parse(await readFile(`${file}.meta.json`, 'utf8')).id).toBe(given);
  });

  /*
   * The window decodes each prefab itself, so that one this build refuses is
   * one it can name with why; the main process hands every file over as it is,
   * under its sidecar's id.
   */
  it('hands every prefab file over as it is, under its sidecar\'s id, refused or not', async () => {
    const { root, invoke } = await desk();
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

    const read = (await invoke(CHANNELS.assets.list, 1)).documents['prefab'] ?? {};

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
    const { invoke, devicesFile, settingsFile } = await desk();
    await expect(
      invoke(CHANNELS.settings.setApplication, 1, { 'devices.token': 'ZYXWVUTSRQPONMLKJIHGFEDCBA', 'devices.port': 70000 }),
    ).rejects.toThrow(/devices\.token: is no application setting this build registers[\s\S]*devices\.port: must be a whole number from 1 to 65535/);
    expect(await readFile(devicesFile.path, 'utf8')).toBe(devicesFile.contents);
    expect(await readFile(settingsFile.path, 'utf8')).toBe(settingsFile.contents);
  });

  it('lets a window choose an address, a transport and live reload, as settings', async () => {
    const { invoke, devicesFile, settingsFile } = await desk();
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
  });

  it('refuses layout preferences dockview could not read back, and writes nothing', async () => {
    const { invoke, userData } = await desk();
    const file = join(userData, 'layouts.json');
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

describe('the assets a window asks for', () => {
  /** The paths the window is given for the project's assets. */
  const listed = async ({ invoke }: Pick<Awaited<ReturnType<typeof desk>>, 'invoke'>): Promise<string[]> =>
    (await invoke(CHANNELS.assets.list, 1)).manifest.assets.map((asset) => asset.path);

  /** An image on the author's disk, outside any project. */
  async function dropped(): Promise<string> {
    const source = join(await mkdtemp(join(tmpdir(), 'studio-ipc-drop-')), 'brick.png');
    await writeFile(source, pngOf());
    return source;
  }

  it('are the open project’s, from the picker to the Trash', async () => {
    const { invoke, answers } = await desk();
    answers.picked = [await dropped()];

    const { sessionId, files, folder } = await invoke(CHANNELS.assets.browseAndOpenImport, 1, 'walls');
    expect(await listed({ invoke })).toEqual([]);
    const plan = files.map(({ id, fileName, settings }) => ({ fileId: id, fileName, folder, settings }));
    expect((await invoke(CHANNELS.assets.commitImport, 1, sessionId, plan)).imported).toHaveLength(1);
    expect(await listed({ invoke })).toEqual(['assets/walls/brick.png']);

    await invoke(CHANNELS.assets.createFolder, 1, 'props');
    await invoke(CHANNELS.assets.createFolder, 1, 'later');
    await invoke(CHANNELS.assets.move, 1, 'assets/walls/brick.png', 'props');
    await invoke(CHANNELS.assets.renameFolder, 1, 'props', 'rooms');
    await invoke(CHANNELS.assets.removeFolder, 1, 'later');
    expect((await invoke(CHANNELS.assets.list, 1)).manifest.folders).not.toContain('later');
    expect(await listed({ invoke })).toEqual(['assets/rooms/brick.png']);

    await invoke(CHANNELS.assets.remove, 1, 'assets/rooms/brick.png');
    expect(await listed({ invoke })).toEqual([]);
  });

  it('are refused to an import that was cancelled, and a picker dismissed opens none', async () => {
    const { invoke } = await desk();
    const { sessionId } = await invoke(CHANNELS.assets.openImport, 1, [await dropped()], '');
    await invoke(CHANNELS.assets.cancelImport, 1, sessionId);

    await expect(invoke(CHANNELS.assets.commitImport, 1, sessionId, [])).rejects.toThrow('That import is no longer open.');
    expect(await invoke(CHANNELS.assets.browseAndOpenImport, 1, '')).toMatchObject({ sessionId: '', files: [] });
  });
});

describe('restarting a device', () => {
  it('names a device by its id, and nothing else', async () => {
    const { invoke } = await desk();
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
    const { invoke } = await desk();
    await expect(invoke(CHANNELS.devices.screenshot, 1, '../x')).rejects.toThrow(
      'devices:screenshot: arguments refused\n[0]: expected a device id, found "../x"',
    );
    await expect(invoke(CHANNELS.devices.screenshot, 1, { device: 'abc12345' })).rejects.toThrow(
      'devices:screenshot: arguments refused',
    );
  });

  it('is shown in the file manager only when this session saved it', async () => {
    const { invoke, session, shown } = await desk();
    const saved = join(tmpdir(), 'Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png');

    await expect(invoke(CHANNELS.devices.revealScreenshot, 1, saved)).rejects.toThrow(
      'That file was not saved by this session.',
    );
    await expect(invoke(CHANNELS.devices.revealScreenshot, 1, { path: saved })).rejects.toThrow(
      'devices:revealScreenshot: arguments refused',
    );
    expect(shown).toEqual([]);

    session.noteScreenshot(saved);
    await invoke(CHANNELS.devices.revealScreenshot, 1, saved);
    expect(shown).toEqual([saved]);
  });
});

describe('showing a file in the file manager', () => {
  it("shows a file of the project, a scene's as much as an asset's", async () => {
    const { root, invoke, shown, session } = await desk();
    const scene = await firstScene(session);

    await invoke(CHANNELS.assets.revealInFileManager, 1, scene.path);

    expect(shown).toEqual([join(root, scene.path)]);
  });

  it('says so when nothing is there, and shows nothing', async () => {
    // `showItemInFolder` answers nothing either way: a file moved away in the
    // Finder opened nothing and said nothing.
    const { invoke, shown } = await desk();

    await expect(
      invoke(CHANNELS.assets.revealInFileManager, 1, 'scenes/gone.scene.json'),
    ).rejects.toThrow('There is no file at scenes/gone.scene.json');
    expect(shown).toEqual([]);
  });

  it('reads a scene that is there, and names one that has gone', async () => {
    // Revert reads the window's own file back; a game moving on reads the next
    // scene's. Node's `ENOENT` and an absolute path told the person nothing.
    const { invoke, session } = await desk();
    const scene = await firstScene(session);

    const read = await invoke(CHANNELS.project.readScene, 1, scene.path);
    expect(unwrap(decodeScene(registries, read), 'Scene file').id).toBe(scene.id);
    await expect(invoke(CHANNELS.project.readScene, 1, 'scenes/gone.scene.json')).rejects.toThrow(
      'There is no file at scenes/gone.scene.json',
    );
  });

  it('still refuses a path outside the project', async () => {
    const { invoke, shown } = await desk();

    await expect(invoke(CHANNELS.assets.revealInFileManager, 1, '../outside')).rejects.toThrow(
      'outside the project',
    );
    expect(shown).toEqual([]);
  });
});

describe('a new device link', () => {
  it('changes nothing in the file but the token', async () => {
    const { invoke, devicesFile } = await desk();
    const found: unknown = JSON.parse(devicesFile.contents);

    await invoke(CHANNELS.devices.regenerateToken, 1);

    const written: unknown = JSON.parse(await readFile(devicesFile.path, 'utf8'));
    expect(written).toEqual({ version: 2, token: expect.any(String), screenshotFolders: {} });
    expect(written).not.toEqual(found);
  });
});

describe('the project a window opens', () => {
  it('is the one the main built the window for, on the scene it settles on', async () => {
    const { root, invoke, session, timeline } = await desk();
    session.release();

    const opened = await invoke(CHANNELS.project.open, 1, null);

    expect(opened.summary.path).toBe(root);
    expect(session.requireProject().path).toBe(root);
    // The window was opened without a scene id: this is how the table learns
    // which one it shows.
    expect(timeline).toEqual([['noted', 1, opened.project.startScene]]);
  });

  it('is refused to a window that was built for none', async () => {
    const { invoke, session, answers } = await desk();
    session.release();
    answers.project = null;

    await expect(invoke(CHANNELS.project.open, 1, null)).rejects.toThrow('This window was opened for no project.');

    expect(session.project()).toBeNull();
  });

  it('is never a folder the window names', async () => {
    // Whatever runs in the window can call the bridge, a project's own script
    // included, and there are other projects on the disk.
    const { root, invoke, session } = await desk();
    const { path: other } = await createProject({ registries, playerRoots: [], onAssetsChanged: () => undefined }, 'Other', await mkdtemp(join(tmpdir(), 'studio-ipc-')));

    // Read as a scene id, which no scene of this project has.
    expect((await invoke(CHANNELS.project.open, 1, other)).summary.path).toBe(root);
    expect(session.requireProject().path).toBe(root);
  });
});

describe('a scene saved', () => {
  it('is written inside the open project, and nowhere else', async () => {
    const { root, invoke, session } = await desk();
    const { path } = await firstScene(session);
    const scene = serializeScene(registries, createEmptyScene('Saved'));

    await invoke(CHANNELS.project.saveScene, 1, path, scene);
    expect(await readFile(join(root, path), 'utf8')).toBe(scene);

    await expect(invoke(CHANNELS.project.saveScene, 1, '../outside.scene.json', '{}')).rejects.toThrow('outside the project');
    expect(await readdir(dirname(root))).toEqual(['Races']);
  });
});

describe('the refusals that exist only at the boundary', () => {
  it('will not delete a scene another window has open, and leaves the file', async () => {
    const { root, invoke, answers, session } = await desk();
    const scene = await firstScene(session);
    answers.sceneOpenElsewhere = true;

    await expect(invoke(CHANNELS.project.deleteScene, 1, scene.id)).rejects.toThrow(
      'open in another window',
    );

    // The point of refusing early: the other window would have stayed open on
    // a file that was gone, and its next save would have written back a scene
    // the project no longer lists.
    await expect(stat(join(root, scene.path))).resolves.toBeDefined();
  });

  it('will not reveal a folder this session did not export to', async () => {
    const { invoke } = await desk();

    await expect(invoke(CHANNELS.build.revealOutput, 1, tmpdir())).rejects.toThrow(
      'not produced by this session',
    );
  });

  it('keeps an output folder on this computer, and out of the project', async () => {
    // `project.json` is shared with the game, and the folder is a path on the
    // author's disk: their home folder, so usually their name.
    const { root, invoke, userData, answers } = await desk();
    const folder = join(userData, 'Races for the web');
    answers.picked = [folder];

    expect(await invoke(CHANNELS.build.chooseOutputDir, 1, 'web')).toBe(folder);
    expect(await invoke(CHANNELS.build.outputDirs, 1)).toEqual({ web: folder });
    expect(await readFile(join(root, PROJECT_FILE_NAME), 'utf8')).not.toContain('Races for the web');
  });
});

describe('the scripts and the export of the open project', () => {
  it('makes a script, and compiles it as Play runs it', async () => {
    const { root, invoke } = await desk();

    const path = await invoke(CHANNELS.scripts.create, 1, 'Spinner');
    expect(await readFile(join(root, path), 'utf8')).toContain('class Spinner');

    const built = await invoke(SCRIPT_CHANNELS.build, 1);
    expect(built).toMatchObject({ scriptCount: 1, errors: [] });
    expect(built.code).toContain('Spinner');
  });

  it('exports into the folder this computer keeps, and shows that folder afterwards', async () => {
    const { invoke, answers, shown, userData } = await desk();
    const folder = join(userData, 'web');
    answers.picked = [folder];
    await expect(invoke(CHANNELS.build.export, 1)).rejects.toThrow('has no output folder');

    await invoke(CHANNELS.build.chooseOutputDir, 1, 'web');
    expect((await invoke(CHANNELS.build.export, 1)).outputDir).toBe(folder);
    expect(await readdir(folder)).toContain('index.html');

    await invoke(CHANNELS.build.revealOutput, 1, folder);
    expect(shown).toEqual([folder]);
  });
});

describe('what the other windows are told', () => {
  it('tells every other editor window, and never the one that asked', async () => {
    const { invoke, openEditor } = await desk();
    const [asking, second, third] = [openEditor(1), openEditor(2), openEditor(3)];

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    // The asker already has the answer as the call's return value; sending it
    // again would be a second render of a change it has already applied.
    expect(asking.told).toEqual([]);
    expect(second.told.map((entry) => entry.channel)).toEqual([EVENTS.projectChanged.name]);
    expect(third.told).toHaveLength(1);
  });

  it('skips a window that has been destroyed', async () => {
    const { invoke, openEditor } = await desk();
    openEditor(1);
    const gone = openEditor(2, true);

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    expect(gone.told).toEqual([]);
  });

  it('notes the window a Save As moves onto the copy, before any other hears of it', async () => {
    const { invoke, timeline, openEditor } = await desk();
    openEditor(1);
    openEditor(2);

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
    const { invoke, timeline } = await desk();
    const boss = fixedId('scene', 'boss');

    expect(await invoke(CHANNELS.project.focusScene, 1, boss)).toBe(false);
    expect(await invoke(CHANNELS.project.switchScene, 1, boss)).toBe(true);

    expect(timeline).toEqual([
      ['focused', 1, boss],
      ['claimed', 1, boss],
    ]);
  });

  it('refuses to focus or claim what is not a scene id, before the windows hear of it', async () => {
    const { invoke, timeline } = await desk();
    await expect(invoke(CHANNELS.project.focusScene, 1, 42)).rejects.toThrow(/^project:focusScene: arguments refused/);
    await expect(invoke(CHANNELS.project.switchScene, 1, 42)).rejects.toThrow(/^project:switchScene: arguments refused/);
    expect(timeline).toEqual([]);
  });

  it('notes no window for a new scene, which its own switch moves onto', async () => {
    const { invoke, timeline, openEditor } = await desk();
    openEditor(1);
    openEditor(2);

    await invoke(CHANNELS.project.createScene, 1, 'Boss', null);

    expect(timeline).toEqual([['told', 2, EVENTS.projectChanged.name]]);
  });

  it('sends a scene made, copied, renamed or deleted as the project it leaves, which every window reads', async () => {
    // A call answers its asker with the scene too, and the event has no field
    // for it: sent as it was, the other windows refused the whole message, and
    // their Scene menu went on without the new scene.
    const { invoke, openEditor, session } = await desk();
    openEditor(1);
    const other = openEditor(2);
    const { id: first, name } = await firstScene(session);
    const listed = () => {
      const { payload } = assertDefined(other.told.at(-1), 'what the other window was told');
      return unwrap(EVENTS.projectChanged.decode(payload, []), 'projectChanged').scenes.map((scene) => scene.name).sort();
    };

    const { scene } = await invoke(CHANNELS.project.createScene, 1, 'Boss', null);
    expect(listed()).toEqual(['Boss', name]);
    await invoke(CHANNELS.project.duplicateScene, 1, first, 'Copy');
    expect(listed()).toEqual(['Boss', 'Copy', name]);
    await invoke(CHANNELS.project.renameScene, 1, scene.id, 'Finale');
    expect(listed()).toEqual(['Copy', 'Finale', name]);
    await invoke(CHANNELS.project.deleteScene, 1, scene.id);
    expect(listed()).toEqual(['Copy', name]);
  });

  it('broadcasts the scene list even when only the settings changed', async () => {
    const { invoke, openEditor } = await desk();
    openEditor(1);
    const other = openEditor(2);

    const returned = await invoke(CHANNELS.project.setSettings, 1, { 'scenes.loading': 'splash' });

    // The two differ on purpose. The asker gets the file it changed; the others
    // hold a whole `ProjectContents`, so handing them the file alone would
    // leave them adopting an empty scene list.
    expect(returned).not.toHaveProperty('scenes');
    const { payload } = assertDefined(other.told[0], 'what the other window was told');
    const contents = unwrap(EVENTS.projectChanged.decode(payload, []), 'projectChanged');
    expect(contents.project.settings['scenes.loading']).toBe('splash');
    expect(contents.scenes.length).toBeGreaterThan(0);
  });
});
