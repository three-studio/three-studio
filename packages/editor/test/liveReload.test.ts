import {
  LAUNCH_SNAPSHOT_VERSION,
  PROJECT_FORMAT_VERSION,
  assertDefined,
  devicesLiveReload,
  createEmptyScene,
  createEntity,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createPrefabInstance,
  createStarterScene,
  decodeLaunchSnapshotJson,
  decodeScene,
  documentsOf,
  fixedId,
  readDocument,
  type DeviceServerStatus,
  type LaunchSnapshot,
  type LaunchSnapshotJson,
  type ProjectFile,
  unwrap,
  prefabKind,
  physicsMaterialKind,
  materialKind,
} from '@three-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { held, prefabWith } from '../../core/test/fixtures';
import { addEntity } from '../src/commands/sceneCommands';
import {
  LIVE_RELOAD_PAUSE_MS,
  createLiveReload,
  sameLaunchInputs,
  watchLiveReload,
  type LiveReloadEnv,
} from '../src/shell/liveReload';
import { launchSnapshot } from '../src/viewport/PlaySession';
import { builtInRegistries } from './registries';
import { settingsWith } from '../../core/test/fixtures';
import { seed, testHost, testServices, seedDocuments } from './services';

const registries = builtInRegistries();
/**
 * The host a relaunch crosses, whose answer makes the launch current — as the
 * server's next status would say.
 */
const host = testHost({
  'contributed:devices.launch': () => {
    const status = running(`L${sent().length + 1}`);
    seed(services.devices.store, { status });
    return status;
  },
});
const services = testServices({ registries, host: host.bridge });

/*
 * Live reload: every device relaunched a second after the last change, from
 * the window whose launch is current — and all the moments it does nothing.
 * A relaunch restarts every phone, so the one sent for nothing is the
 * failure worth pinning: a gesture under way, Play, a screen that already
 * shows what was launched.
 */

const STONE = fixedId('asset', 'stone');
const ICE = fixedId('asset', 'ice');

function snapshot(): LaunchSnapshot {
  return {
    version: LAUNCH_SNAPSHOT_VERSION,
    entry: { id: fixedId('scene', 'scene-1'), name: 'Level 1', scene: createStarterScene() },
    libraries: new Map([
      held(materialKind, new Map([[STONE, createMaterial('#808080')]])),
      held(physicsMaterialKind, new Map([[ICE, createPhysicsMaterial()]])),
    ]),
    settings: { 'rendering.exposure': 1.5, 'physics.gravity': [0, -3, 0] },
  };
}

/** The same launch under new objects, as a refresh of the stores leaves it: a kind's format stays its own. */
function remade({ libraries, ...rest }: LaunchSnapshot): LaunchSnapshot {
  const again = [...libraries].map(([kind, { format, documents }]) => [kind, { format, documents: structuredClone(documents) }] as const);
  return { ...structuredClone(rest), libraries: new Map(again) };
}

/** The same launch, its first entity moved along x. */
function moved(from: LaunchSnapshot, x: number): LaunchSnapshot {
  const next = remade(from);
  const first = assertDefined([...next.entry.scene.entities.values()][0], 'the first entity');
  first.transform.position[0] = x;
  return next;
}

/** An object with its keys the other way round, as another path to the same state could build it. */
function reversed<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).reverse()) as T;
}

/**
 * The window, as live reload sees it: each answer a field the test sets. A
 * relaunch settles only when the test says, and then what it sent is what
 * was launched — as a status naming it would make it.
 */
function harness(launched: LaunchSnapshot = snapshot()) {
  const state = {
    active: true,
    held: false,
    playing: false,
    screen: moved(launched, 5),
    launched,
    relaunched: [] as LaunchSnapshot[],
    pending: [] as (() => void)[],
  };
  const env: LiveReloadEnv = {
    active: () => state.active,
    held: () => state.held,
    playing: () => state.playing,
    read: () => state.screen,
    launched: () => state.launched,
    relaunch: (sent) => {
      state.relaunched.push(sent);
      return new Promise<void>((resolve) => {
        state.pending.push(() => {
          state.launched = sent;
          resolve();
        });
      });
    },
  };
  return { state, env };
}

/** Lets a settled relaunch's callbacks run. */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the pause', () => {
  it('relaunches once, a second after a change, with what is on screen then', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
    expect(state.relaunched).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(state.relaunched).toHaveLength(1);
    expect(state.relaunched[0]).toBe(state.screen);
  });

  it('starts again with each change, and relaunches once, after the last', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(600);
    live.poke();
    vi.advanceTimersByTime(600);
    live.poke();
    vi.advanceTimersByTime(999);
    expect(state.relaunched).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(state.relaunched).toHaveLength(1);
  });
});

describe('a pause that ends and does nothing', () => {
  it('while live reload is not active', () => {
    const { state, env } = harness();
    state.active = false;
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });

  it('during a gesture, whose release starts the pause again', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    state.held = true;
    live.poke();
    vi.advanceTimersByTime(3_000);
    expect(state.relaunched).toEqual([]);

    state.held = false;
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
    expect(state.relaunched).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(state.relaunched).toHaveLength(1);
  });

  it('during Play, whose Stop starts the pause again', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    state.playing = true;
    live.poke();
    vi.advanceTimersByTime(3_000);
    expect(state.relaunched).toEqual([]);

    state.playing = false;
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    expect(state.relaunched).toHaveLength(1);
  });

  it('when the screen holds what was launched, under new objects', () => {
    const { state, env } = harness();
    state.screen = remade(state.launched);
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });
});

describe('one relaunch at a time', () => {
  it('leaves a check for when the relaunch in flight settles, which relaunches at once', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    const later = moved(state.launched, 9);
    state.screen = later;

    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    expect(state.relaunched).toHaveLength(1);

    state.pending.shift()!();
    await flush();
    expect(state.relaunched).toHaveLength(2);
    expect(state.relaunched[1]).toBe(later);
  });

  it('relaunches nothing then, when the screen is back to what the first one sent', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    const first = state.screen;
    state.screen = moved(first, 9);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

    state.screen = remade(first);
    state.pending.shift()!();
    await flush();

    expect(state.relaunched).toEqual([first]);
  });
});

describe('disposing of it', () => {
  it('ends the pause under way', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    live.poke();
    live.dispose();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });

  it('checks nothing when a relaunch in flight settles afterwards', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    state.screen = moved(state.screen, 9);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

    live.dispose();
    state.pending.shift()!();
    await flush();

    expect(state.relaunched).toHaveLength(1);
  });
});

describe('the same launch', () => {
  it('is a snapshot and itself, a copy of it, and the same data in another key order', () => {
    const a = snapshot();
    const keysTurned = {
      ...a,
      settings: reversed(a.settings),
      entry: { ...a.entry, scene: { ...a.entry.scene, entities: new Map([...a.entry.scene.entities].reverse()) } },
    };

    expect(sameLaunchInputs(a, a)).toBe(true);
    expect(sameLaunchInputs(a, remade(a))).toBe(true);
    expect(sameLaunchInputs(a, keysTurned)).toBe(true);
  });

  it('is not a moved entity, a new material, a changed physics material, another gravity, or the scene renamed', () => {
    const a = snapshot();
    const stones = documentsOf(a.libraries, materialKind);
    const sandToo = held(materialKind, new Map([...stones, [fixedId('asset', 'sand'), createMaterial('#c2b280')]]));
    const withMaterial = { ...a, libraries: new Map([...a.libraries, sandToo]) };
    const slippery = held(physicsMaterialKind, new Map([[ICE, { ...createPhysicsMaterial(), friction: 0 }]]));
    const slipperier = { ...a, libraries: new Map([...a.libraries, slippery]) };
    const lighter = { ...a, settings: { ...a.settings, 'physics.gravity': [0, -1.62, 0] } };
    const renamed = { ...a, entry: { ...a.entry, name: 'Level 2' } };

    expect(sameLaunchInputs(a, moved(a, 5))).toBe(false);
    expect(sameLaunchInputs(a, withMaterial)).toBe(false);
    expect(sameLaunchInputs(a, slipperier)).toBe(false);
    expect(sameLaunchInputs(a, lighter)).toBe(false);
    expect(sameLaunchInputs(a, renamed)).toBe(false);
  });
});

/*
 * ------------------------------------------------- watching a real window
 *
 * The stores as the editor has them, the bridge answering every launch as
 * the server would — the new launch current, its status heard — and a bare
 * `EventTarget` for the window, so a gesture is an event a test dispatches.
 */

const SCENE_ID = fixedId('scene', 'window-scene');
const PREFAB_ID = fixedId('asset', 'prefab-under-test');
const MATERIAL_ID = fixedId('asset', 'material-under-test');

const project: ProjectFile = {
  version: PROJECT_FORMAT_VERSION,
  name: 'Live',
  engineVersion: '0.1.0',
  startScene: SCENE_ID,
  settings: {},
};

/** The project file as another window's write hands it to this one, with the list it holds. */
function adopted(file: ProjectFile): void {
  services.project.adoptContents({ project: file, scenes: [...services.project.store.getState().scenes], refusedScenes: [] });
}

function running(launch: string, overrides: Partial<DeviceServerStatus> = {}): DeviceServerStatus {
  return {
    state: 'running',
    transport: 'http',
    port: 7700,
    requestedPort: 7700,
    portHolder: null,
    urls: [],
    selectedUrl: null,
    launch: { id: launch, at: 1, sceneName: 'Level One' },
    reachedFromNetwork: false,
    address: null,
    devices: [],
    certificate: null,
    ...overrides,
  };
}

const { documents } = services;
const materials = () => services.assets.library(materialKind).documents;

/** Where this test's relaunches start among the host's calls. */
let firstCall = 0;
/**
 * What each relaunch of this test sent, in order, as it crossed the bridge:
 * its documents are text. Read from the calls, which the host hears as they
 * are made, before it answers.
 */
const sent = (): LaunchSnapshotJson[] =>
  host.invoked
    .slice(firstCall)
    .filter(([name]) => name === 'contributed:devices.launch')
    .map(([, args]) => unwrap(decodeLaunchSnapshotJson(args[0]), 'Launch'));
const stops: (() => void)[] = [];
let cube = fixedId('entity', 'cube');

/** The entry scene a relaunch sent, read back from its text. */
const sentScene = (index: number) =>
  unwrap(decodeScene(registries, assertDefined(sent()[index], `relaunch ${index}`).entry.sceneJson), 'Scene file');

/** Every relaunch's callbacks, run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

function moveCube(x: number): void {
  documents.mutate('Move Cube', (scene) => {
    assertDefined(scene.entities.get(cube), 'the cube').transform.position[0] = x;
  });
}

/** Turns the setting on or off, as a Save in any window does. */
function liveReload(on: boolean): void {
  seed(services.settings.store, { application: settingsWith([devicesLiveReload, on]) });
}

/**
 * Starts watching, with live reload on and the current launch this window's,
 * made from what is on screen now.
 */
function watch(target: EventTarget = new EventTarget()): EventTarget {
  liveReload(true);
  seed(services.devices.store, {
    status: running('L1'),
    ownLaunch: { id: 'L1', snapshot: launchSnapshot(services) },
    liveReloadRefused: null,
  });
  stops.push(watchLiveReload(registries, services, target));
  return target;
}

const pointer = (type: string, pointerId = 1): Event => Object.assign(new Event(type), { pointerId });

describe('watching the window', () => {
  beforeEach(async () => {
    firstCall = host.invoked.length;
    await documents.closePrefabs();
    services.play.stop();
    seed(services.project.store, {
      project,
      sceneId: SCENE_ID,
      scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }],
    });
    const root = createMeshEntity('box');
    root.entity.name = 'Crate';
    // Filed under its own id, as the main process reads a prefab.
    seedDocuments(services.assets, prefabKind, new Map([[PREFAB_ID, { ...prefabWith('Crate', [root], root.entity.id), id: PREFAB_ID }]]));
    seedDocuments(services.assets, materialKind, new Map([[MATERIAL_ID, createMaterial()]]));
    seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, createPhysicsMaterial()]]));
    // As the service's own does once the file is written: the table takes it.
    vi.spyOn(services.assets, 'saveDocument').mockImplementation(async (kind, assetId, document) => {
      const { documents } = services.assets.library(kind);
      seedDocuments(services.assets, kind, new Map(documents).set(assetId, document));
    });
    documents.load(createEmptyScene());
    cube = addEntity(documents, createMeshEntity('box'));
    addEntity(documents, createEntity('Crate', [createPrefabInstance(PREFAB_ID)]));
    documents.select([]);
  });

  afterEach(async () => {
    for (const stop of stops.splice(0)) stop();
    await documents.closePrefabs();
    vi.restoreAllMocks();
  });

  describe('relaunches, a second after', () => {
    it('an entity moved', async () => {
      watch();

      moveCube(4);
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      await settle();

      expect(sent()).toHaveLength(1);
      expect(sentScene(0).entities.get(cube)?.transform.position[0]).toBe(4);
      expect(services.devices.store.getState().ownLaunch?.id).toBe('L2');
    });

    it('an undo', () => {
      moveCube(4);
      watch();

      documents.undo();
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
      expect(sentScene(0).entities.get(cube)?.transform.position[0]).toBe(0);
    });

    it('a material changed', () => {
      watch();

      seedDocuments(services.assets, materialKind, new Map(materials()).set(MATERIAL_ID, createMaterial('#ff0000')));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
    });

    it('a physics material changed', () => {
      watch();

      seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, { ...createPhysicsMaterial(), friction: 0 }]]));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
    });

    it('the project adopted again with another gravity', () => {
      watch();

      adopted({ ...project, settings: { ...project.settings, 'physics.gravity': [0, -1.62, 0] } });
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
      expect(sent()[0]!.settings['physics.gravity']).toEqual([0, -1.62, 0]);
    });
  });

  describe('relaunches nothing after', () => {
    it.each([
      ['a selection', () => documents.select([cube])],
      ['a save', () => documents.sceneSaved(documents.store.getState().scene.revision)],
      ['the scene loaded again, an equal copy', () => documents.load(structuredClone(documents.content()))],
      [
        'the asset tables made anew, as a refresh makes them',
        () => {
          seedDocuments(services.assets, materialKind, structuredClone(materials()));
          seedDocuments(services.assets, prefabKind, structuredClone(services.assets.library(prefabKind).documents));
          seedDocuments(services.assets, physicsMaterialKind, structuredClone(services.assets.library(physicsMaterialKind).documents));
        },
      ],
      [
        'the project adopted again unchanged',
        () => adopted(structuredClone(project)),
      ],
    ])('%s', (_what, change) => {
      watch();

      change();
      vi.advanceTimersByTime(5_000);

      expect(sent()).toEqual([]);
    });

    it('a prefab opened, then left without an edit', async () => {
      watch();

      documents.openPrefab(PREFAB_ID);
      vi.advanceTimersByTime(5_000);
      expect(sent()).toEqual([]);

      await documents.closePrefabs();
      vi.advanceTimersByTime(5_000);
      expect(sent()).toEqual([]);
    });
  });

  it('relaunches an edit made in Prefab Mode, the prefab composed, the scene the one it was opened from', async () => {
    const scene = documents.content();
    watch();

    documents.openPrefab(PREFAB_ID);
    const inside = addEntity(documents, createMeshEntity('sphere'));
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

    expect(sent()).toHaveLength(1);
    expect(sentScene(0)).toEqual(scene);
    const prefab = unwrap(
      readDocument(registries, prefabKind, assertDefined(sent()[0]?.libraries['prefab']?.[PREFAB_ID], 'the prefab sent'), PREFAB_ID),
      'Prefab file',
    );
    expect(prefab.entities.get(inside)).toBeDefined();
  });

  describe('holds while', () => {
    it('a pointer is down, and relaunches a second after it is let go', () => {
      const target = watch();

      target.dispatchEvent(pointer('pointerdown'));
      moveCube(4);
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      target.dispatchEvent(pointer('pointerup'));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(sent()).toHaveLength(1);
    });

    it('two pointers are down, until the last is let go', () => {
      const target = watch();

      target.dispatchEvent(pointer('pointerdown', 1));
      target.dispatchEvent(pointer('pointerdown', 2));
      moveCube(4);
      target.dispatchEvent(pointer('pointercancel', 1));
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      target.dispatchEvent(pointer('pointerup', 2));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
      expect(sent()).toHaveLength(1);
    });

    it('something is dragged, and relaunches a second after the drop', () => {
      const target = watch();

      target.dispatchEvent(new Event('dragstart'));
      moveCube(4);
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      target.dispatchEvent(new Event('drop'));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
      expect(sent()).toHaveLength(1);
    });

    it('a pointer is down, until the window loses the focus', () => {
      // A release outside the window is not always seen.
      const target = watch();

      target.dispatchEvent(pointer('pointerdown'));
      moveCube(4);
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      target.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
      expect(sent()).toHaveLength(1);
    });
  });

  describe('Play', () => {
    it('holds a change made during it, until a second after Stop', () => {
      watch();

      services.play.play();
      // A material, since the scene is locked during Play and the asset tables
      // are not.
      seedDocuments(services.assets, materialKind, new Map(materials()).set(MATERIAL_ID, createMaterial('#ff0000')));
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      services.play.stop();
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(sent()).toHaveLength(1);
    });

    it('holds a change made just before it, until Stop', () => {
      watch();

      moveCube(4);
      vi.advanceTimersByTime(500);
      services.play.play();
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      services.play.stop();
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
      expect(sent()).toHaveLength(1);
    });
  });

  describe('relaunches nothing while it is not active', () => {
    it.each([
      ['live reload off', running('L1'), false],
      ['the devices on another window’s launch', running('L9'), true],
      ['the server stopped', running('L1', { state: 'stopped', launch: null }), true],
    ])('%s', (_what, status, on) => {
      watch();
      seed(services.devices.store, { status });
      liveReload(on);

      moveCube(4);
      vi.advanceTimersByTime(5_000);

      expect(sent()).toEqual([]);
    });
  });

  it('relaunches a second after being turned on, when the screen already differs', () => {
    watch();
    liveReload(false);
    moveCube(4);
    vi.advanceTimersByTime(3_000);
    expect(sent()).toEqual([]);

    liveReload(true);
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
    expect(sent()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent()).toHaveLength(1);
  });

  it('lets go of every listener and every store once stopped', () => {
    const target = new EventTarget();
    const added = vi.spyOn(target, 'addEventListener');
    const removed = vi.spyOn(target, 'removeEventListener');
    watch(target);

    stops.pop()!();
    moveCube(4);
    vi.advanceTimersByTime(5_000);

    expect(sent()).toEqual([]);
    const listeners = (calls: unknown[][]) => calls.map(([type, listener]) => [type, listener]);
    expect(added.mock.calls.length).toBeGreaterThan(0);
    expect(listeners(removed.mock.calls)).toEqual(listeners(added.mock.calls));
  });
});
