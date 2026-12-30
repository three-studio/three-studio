import {
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createEmptyScene,
  createEntity,
  createPrefabInstance,
  decodeScene,
  documentsOf,
  fixedId,
  readDocument,
  unwrap,
  prefabKind,
  type EntityId,
  type SettingsJson,
  type PrefabDoc,
  type ProjectFile,
} from '@three-studio/core';
import { devicesLiveReload } from '@three-studio/devices/core';
import {
  decodeLaunchSnapshotJson,
  type DeviceServerStatus,
  type LaunchSnapshot,
  type LaunchSnapshotJson,
} from '@three-studio/devices/host-api';
import { afterEach, beforeEach, describe, expect, it as base, vi } from 'vitest';
import { held, prefabWith, sceneWith, settingsWith } from '../../../packages/core/test/fixtures';
import { addEntity } from '../../../packages/editor/src/commands/sceneCommands';
import { seed, testHost, testServices, seedDocuments } from '../../../packages/editor/test/services';
import * as samples from '../../../test/samples/core';
import { launchSnapshot } from '../src/editor/commands';
import { LIVE_RELOAD_PAUSE_MS, createLiveReload, sameLaunchInputs, watchLiveReload, type LiveReloadEnv } from '../src/editor/liveReload';
import { devices as devicesService } from '../src/editor/service';
import { sampledRegistries } from './windowRegistries';

const registries = sampledRegistries();
/**
 * The host a relaunch crosses, whose answer makes the launch current — as the
 * server's next status would say.
 */
const host = testHost({
  'contributed:devices.launch': () => {
    // The one after what is current: `L2` after `L1`.
    const before = devicesService.of(services).store.getState().status?.launch?.id ?? 'L0';
    const status = running(`L${Number(before.slice(1)) + 1}`);
    seed(devicesService.of(services).store, { status });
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

const SLOW = fixedId('asset', 'slow');
const PREFAB_ID = fixedId('asset', 'prefab-under-test');

/** A prefab filed under its own id, as the main process reads one. */
function crate(): PrefabDoc {
  const root = samples.boxEntity('Crate');
  return { ...prefabWith('Crate', [root], root.entity.id), id: PREFAB_ID };
}

function snapshot(): LaunchSnapshot {
  return {
    entry: { id: fixedId('scene', 'scene-1'), name: 'Level 1', scene: sceneWith([samples.boxEntity()]) },
    libraries: new Map([
      held(prefabKind, new Map([[PREFAB_ID, crate()]])),
      held(samples.tuningKind, new Map([[SLOW, samples.tuningOf(null)]])),
    ]),
    settings: { 'rendering.exposure': 1.5, 'scenes.persistent': ['hud', 'music'] },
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
function reversed(settings: SettingsJson): SettingsJson {
  return Object.fromEntries(Object.entries(settings).reverse());
}

/**
 * The window, as live reload sees it: each answer a field the test sets. A
 * relaunch settles only when the test says, and then what it sent is what
 * was launched — as a status naming it would make it.
 */
function harness(launched: LaunchSnapshot = snapshot()) {
  const state: {
    active: boolean;
    held: boolean;
    playing: boolean;
    screen: LaunchSnapshot;
    launched: LaunchSnapshot;
    readonly relaunched: LaunchSnapshot[];
    readonly pending: (() => void)[];
  } = {
    active: true,
    held: false,
    playing: false,
    screen: moved(launched, 5),
    launched,
    relaunched: [],
    pending: [],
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
  base('relaunches once, a second after a change, with what is on screen then', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
    expect(state.relaunched).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(state.relaunched).toHaveLength(1);
    expect(state.relaunched[0]).toBe(state.screen);
  });

  base('starts again with each change, and relaunches once, after the last', () => {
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
  base('while live reload is not active', () => {
    const { state, env } = harness();
    state.active = false;
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });

  base('during a gesture, whose release starts the pause again', () => {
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

  base('during Play, whose Stop starts the pause again', () => {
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

  base('when the screen holds what was launched, under new objects', () => {
    const { state, env } = harness();
    state.screen = remade(state.launched);
    const live = createLiveReload(env);

    live.poke();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });
});

describe('one relaunch at a time', () => {
  base('leaves a check for when the relaunch in flight settles, which relaunches at once', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    const later = moved(state.launched, 9);
    state.screen = later;

    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    expect(state.relaunched).toHaveLength(1);

    assertDefined(state.pending.shift(), 'the relaunch in flight')();
    await flush();
    expect(state.relaunched).toHaveLength(2);
    expect(state.relaunched[1]).toBe(later);
  });

  base('relaunches nothing then, when the screen is back to what the first one sent', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    const first = state.screen;
    state.screen = moved(first, 9);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

    state.screen = remade(first);
    assertDefined(state.pending.shift(), 'the relaunch in flight')();
    await flush();

    expect(state.relaunched).toEqual([first]);
  });
});

describe('disposing of it', () => {
  base('ends the pause under way', () => {
    const { state, env } = harness();
    const live = createLiveReload(env);

    live.poke();
    live.dispose();
    vi.advanceTimersByTime(5_000);

    expect(state.relaunched).toEqual([]);
  });

  base('checks nothing when a relaunch in flight settles afterwards', async () => {
    const { state, env } = harness();
    const live = createLiveReload(env);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    state.screen = moved(state.screen, 9);
    live.poke();
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

    live.dispose();
    assertDefined(state.pending.shift(), 'the relaunch in flight')();
    await flush();

    expect(state.relaunched).toHaveLength(1);
  });
});

describe('the same launch', () => {
  base('is a snapshot and itself, a copy of it, and the same data in another key order', () => {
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

  base('is not a moved entity, a new document, a changed one, another setting, or the scene renamed', () => {
    const a = snapshot();
    const crates = documentsOf(a.libraries, prefabKind);
    const barrelToo = held(prefabKind, new Map([...crates, [fixedId('asset', 'barrel'), crate()]]));
    const withPrefab = { ...a, libraries: new Map([...a.libraries, barrelToo]) };
    const still = held(samples.tuningKind, new Map([[SLOW, { ...samples.tuningOf(null), gain: 0 }]]));
    const stiller = { ...a, libraries: new Map([...a.libraries, still]) };
    const quieter = { ...a, settings: { ...a.settings, 'scenes.persistent': ['hud'] } };
    const renamed = { ...a, entry: { ...a.entry, name: 'Level 2' } };

    expect(sameLaunchInputs(a, moved(a, 5))).toBe(false);
    expect(sameLaunchInputs(a, withPrefab)).toBe(false);
    expect(sameLaunchInputs(a, stiller)).toBe(false);
    expect(sameLaunchInputs(a, quieter)).toBe(false);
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
const tunings = () => services.assets.library(samples.tuningKind).documents;

/** Every relaunch's callbacks, run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

/** Turns the setting on or off, as a Save in any window does. */
function liveReload(on: boolean): void {
  seed(services.settings.store, { application: settingsWith([devicesLiveReload, on]) });
}

const pointer = (type: string, pointerId = 1): Event => Object.assign(new Event(type), { pointerId });

/** The window on its scene, a cube and a prefab's instance in it, and what a test does there and hears of it. */
const it = base.extend('seen', async ({}, { onCleanup }) => {
  const firstCall = host.invoked.length;
  await documents.closePrefabs();
  services.play.stop();
  seed(services.project.store, {
    project,
    sceneId: SCENE_ID,
    scenes: [{ id: SCENE_ID, name: 'Level One', path: 'scenes/level-one.scene.json', shadowedBy: null }],
  });
  seedDocuments(services.assets, prefabKind, new Map([[PREFAB_ID, crate()]]));
  seedDocuments(services.assets, samples.tuningKind, new Map([[SLOW, samples.tuningOf(null)]]));
  // As the service's own does once the file is written: the table takes it.
  vi.spyOn(services.assets, 'saveDocument').mockImplementation(async (kind, assetId, document) => {
    const { documents } = services.assets.library(kind);
    seedDocuments(services.assets, kind, new Map(documents).set(assetId, document));
  });
  documents.load(createEmptyScene());
  const cube = addEntity(documents, samples.boxEntity());
  addEntity(documents, createEntity('Crate', [createPrefabInstance(PREFAB_ID)]));
  documents.select([]);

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

  /** The entry scene a relaunch sent, read back from its text. */
  const sentScene = (index: number) =>
    unwrap(decodeScene(registries, assertDefined(sent()[index], `relaunch ${index}`).entry.sceneJson), 'Scene file');

  const moveCube = (x: number): void => {
    documents.mutate('Move Cube', (scene) => {
      assertDefined(scene.entities.get(cube), 'the cube').transform.position[0] = x;
    });
  };

  const stops: (() => void)[] = [];
  /**
   * Starts watching, with live reload on and the current launch this window's,
   * made from what is on screen now.
   */
  const watch = (target: EventTarget = new EventTarget()): EventTarget => {
    liveReload(true);
    seed(devicesService.of(services).store, {
      status: running('L1'),
      ownLaunch: { id: 'L1', snapshot: launchSnapshot(services) },
      liveReloadRefused: null,
    });
    stops.push(watchLiveReload(registries, services, target));
    return target;
  };

  const stop = (): void => {
    for (const each of stops.splice(0)) each();
  };
  onCleanup(async () => {
    stop();
    await documents.closePrefabs();
    vi.restoreAllMocks();
  });

  return { cube, sent, sentScene, moveCube, watch, stop };
});

describe('watching the window', () => {
  describe('relaunches, a second after', () => {
    it('an entity moved', async ({ seen: { cube, sent, sentScene, moveCube, watch } }) => {
      watch();

      moveCube(4);
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      await settle();

      expect(sent()).toHaveLength(1);
      expect(sentScene(0).entities.get(cube)?.transform.position[0]).toBe(4);
      expect(devicesService.of(services).store.getState().ownLaunch?.id).toBe('L2');
    });

    it('an undo', ({ seen: { cube, sent, sentScene, moveCube, watch } }) => {
      moveCube(4);
      watch();

      documents.undo();
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
      expect(sentScene(0).entities.get(cube)?.transform.position[0]).toBe(0);
    });

    it('a document of a library changed', ({ seen: { sent, watch } }) => {
      watch();

      seedDocuments(services.assets, samples.tuningKind, new Map(tunings()).set(SLOW, { ...samples.tuningOf(null), gain: 0 }));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
    });

    it('the project adopted again with another setting', ({ seen: { sent, watch } }) => {
      watch();

      adopted({ ...project, settings: { ...project.settings, 'rendering.exposure': 2 } });
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);

      expect(sent()).toHaveLength(1);
      expect(sent()[0]?.settings['rendering.exposure']).toBe(2);
    });
  });

  describe('relaunches nothing after', () => {
    it.for<[string, (cube: EntityId) => unknown]>([
      ['a selection', (cube) => documents.select([cube])],
      ['a save', () => documents.sceneSaved(documents.store.getState().scene.revision)],
      ['the scene loaded again, an equal copy', () => documents.load(structuredClone(documents.content()))],
      [
        'the asset tables made anew, as a refresh makes them',
        () => {
          seedDocuments(services.assets, prefabKind, structuredClone(services.assets.library(prefabKind).documents));
          seedDocuments(services.assets, samples.tuningKind, structuredClone(tunings()));
        },
      ],
      [
        'the project adopted again unchanged',
        () => adopted(structuredClone(project)),
      ],
    ])('%s', ([, change], { seen: { cube, sent, watch } }) => {
      watch();

      change(cube);
      vi.advanceTimersByTime(5_000);

      expect(sent()).toEqual([]);
    });

    it('a prefab opened, then left without an edit', async ({ seen: { sent, watch } }) => {
      watch();

      documents.openPrefab(PREFAB_ID);
      vi.advanceTimersByTime(5_000);
      expect(sent()).toEqual([]);

      await documents.closePrefabs();
      vi.advanceTimersByTime(5_000);
      expect(sent()).toEqual([]);
    });
  });

  it('relaunches an edit made in Prefab Mode, the prefab composed, the scene the one it was opened from', async ({ seen: { sent, sentScene, watch } }) => {
    const scene = documents.content();
    watch();

    documents.openPrefab(PREFAB_ID);
    const inside = addEntity(documents, samples.boxEntity());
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
    it('a pointer is down, and relaunches a second after it is let go', ({ seen: { sent, moveCube, watch } }) => {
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

    it('two pointers are down, until the last is let go', ({ seen: { sent, moveCube, watch } }) => {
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

    it('something is dragged, and relaunches a second after the drop', ({ seen: { sent, moveCube, watch } }) => {
      const target = watch();

      target.dispatchEvent(new Event('dragstart'));
      moveCube(4);
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      target.dispatchEvent(new Event('drop'));
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
      expect(sent()).toHaveLength(1);
    });

    it('a pointer is down, until the window loses the focus', ({ seen: { sent, moveCube, watch } }) => {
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
    it('holds a change made during it, until a second after Stop', ({ seen: { sent, watch } }) => {
      watch();

      services.play.play();
      // A tuning, since the scene is locked during Play and the asset tables
      // are not.
      seedDocuments(services.assets, samples.tuningKind, new Map(tunings()).set(SLOW, { ...samples.tuningOf(null), gain: 0 }));
      vi.advanceTimersByTime(3_000);
      expect(sent()).toEqual([]);

      services.play.stop();
      vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS - 1);
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(sent()).toHaveLength(1);
    });

    it('holds a change made just before it, until Stop', ({ seen: { sent, moveCube, watch } }) => {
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
    it.for<[string, DeviceServerStatus, boolean]>([
      ['live reload off', running('L1'), false],
      ['the devices on another window’s launch', running('L9'), true],
      ['the server stopped', running('L1', { state: 'stopped', launch: null }), true],
    ])('%s', ([, status, on], { seen: { sent, moveCube, watch } }) => {
      watch();
      seed(devicesService.of(services).store, { status });
      liveReload(on);

      moveCube(4);
      vi.advanceTimersByTime(5_000);

      expect(sent()).toEqual([]);
    });
  });

  it('arms no timer for an edit while it is off, or while the devices run another window’s launch', ({ seen: { moveCube, watch } }) => {
    watch();
    liveReload(false);
    moveCube(4);
    expect(vi.getTimerCount()).toBe(0);

    liveReload(true);
    vi.advanceTimersByTime(LIVE_RELOAD_PAUSE_MS);
    seed(devicesService.of(services).store, { status: running('L9') });
    moveCube(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('relaunches a second after being turned on, when the screen already differs', ({ seen: { sent, moveCube, watch } }) => {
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

  it('lets go of every listener and every store once stopped', ({ seen: { sent, moveCube, watch, stop } }) => {
    const target = new EventTarget();
    const added = vi.spyOn(target, 'addEventListener');
    const removed = vi.spyOn(target, 'removeEventListener');
    watch(target);

    stop();
    moveCube(4);
    vi.advanceTimersByTime(5_000);

    expect(sent()).toEqual([]);
    const listeners = (calls: unknown[][]) => calls.map(([type, listener]) => [type, listener]);
    expect(added.mock.calls.length).toBeGreaterThan(0);
    expect(listeners(removed.mock.calls)).toEqual(listeners(added.mock.calls));
  });
});
