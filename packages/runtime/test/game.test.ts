import {
  assertDefined,
  audioSourceType,
  createCameraEntity,
  createEntity,
  createLightEntity,
  createSceneId,
  fixedId,
  modelType,
  noOverrides,
  Registry,
  scenesLoading,
  scenesPersistent,
  type AssetId,
  type ComponentTypeId,
  type EntityTemplate,
  type SceneDoc,
  type SceneId,
} from '@three-studio/core';
import { Box3, BoxGeometry, Group, Mesh, Vector3, type Object3D } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prefabWith, sceneWith, settingsWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { audioOf } from '../src/audio/audioOf';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { Game, type GameOptions } from '../src/game/Game';
import type { SceneApi } from '../src/sceneApi';
import { worldScriptsOf } from '../src/scripting/ScriptWorld';
import type { ScriptClass } from '../src/scripting/scriptBundle';
import { Behaviour } from '../src/scripting/ScriptHost';
import type { SystemDefinition } from '../src/systems/ComponentSystem';
import { StudioTime } from '../src/time/StudioTime';
import type { World, WorldRegistries } from '../src/world/World';
import { serveModels, stubImages, type ModelServer } from './assetFixtures';
import { FakeContext } from './audio/fakeContext';
import { clipsOf } from './audio/rig';
import { bundleOf, standInForTheBrowser, takeTheBrowserBack, withScript } from './physics/rig';
import { builtInRegistries, withoutPhysics } from './registries';

/*
 * A game: one world for the whole of it, into which each scene loads, starts
 * and goes. What a switch keeps — the world, what two scenes share — and what
 * it leaves behind — nothing of the scene left.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const STEP = 1 / 60;

/** A scene of these templates, under a name and an id of its own: two scenes of one world never share an id. */
function scene(name: string, ...templates: readonly EntityTemplate[]): SceneDoc {
  return { ...sceneWith(templates), id: createSceneId(), name };
}

/** A scene with an entity running the script `type`, filed in `scripts` as a build compiles it, and these others. */
function running(
  name: string,
  type: ScriptClass,
  scripts: Map<AssetId, unknown>,
  ...others: readonly EntityTemplate[]
): SceneDoc {
  const runner = withScript(createEntity('Runner'), type);
  for (const [assetId, made] of bundleOf([runner])) scripts.set(assetId, made);
  return scene(name, runner, ...others);
}

function gameOf(
  scenes: Readonly<Record<string, SceneDoc>>,
  extra: Partial<
    Pick<GameOptions, 'assets' | 'registries' | 'scripts' | 'prefabs' | 'view' | 'source'>
  > & {
    loadingScene?: SceneId;
    persistent?: readonly SceneId[];
  } = {},
): Game {
  const registries = builtInRegistries();
  return new Game({
    time: new StudioTime(),
    source: extra.source ?? {
      read: async (name) => {
        const found = scenes[name];
        if (!found) throw new Error(`No scene "${name}".`);
        return structuredClone(found);
      },
    },
    // Rapier is not what this is about, and it is the one slow thing to load.
    registries: extra.registries ?? withoutPhysics(registries),
    scripts: extra.scripts ?? new Map(),
    assets: extra.assets ?? new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    prefabs: extra.prefabs,
    ...(extra.view === undefined ? {} : { view: extra.view }),
    settings: settingsWith(
      ...(extra.loadingScene === undefined ? [] : [[scenesLoading, extra.loadingScene] as const]),
      ...(extra.persistent === undefined ? [] : [[scenesPersistent, extra.persistent] as const]),
    ),
  });
}

/** A turn of the event loop: what has landed is heard. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The game's frames, as a player's loop runs them, until `condition` holds. */
async function framesUntil(game: Game, condition: () => boolean): Promise<void> {
  for (let frame = 0; frame < 5000; frame += 1) {
    if (condition()) return;
    game.update(STEP);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Still waiting after 5 000 frames.');
}

/** The game's frames until `going` settles: a scene behind the loading scene builds as they come. */
async function framed(game: Game, going: Promise<void>): Promise<void> {
  let done = false;
  const outcome = going.then(
    () => null,
    (cause: unknown) => cause,
  );
  void outcome.then(() => {
    done = true;
  });
  await framesUntil(game, () => done);
  const cause = await outcome;
  if (cause !== null) throw cause;
}

/** A script logging its hooks under `name`. */
function logging(name: string, log: string[]): ScriptClass {
  return class extends Behaviour {
    override onAwake() {
      log.push(`${name} awake`);
    }

    override onStart() {
      log.push(`${name} start`);
    }

    override onUpdate() {
      log.push(`${name} update`);
    }

    override onSceneUnload() {
      log.push(`${name} unload`);
    }

    override onDestroy() {
      log.push(`${name} destroy`);
    }
  };
}

/** A scene running `logging(name, log)`, and these others. */
function logged(
  name: string,
  log: string[],
  scripts: Map<AssetId, unknown>,
  ...others: readonly EntityTemplate[]
): SceneDoc {
  return running(name, logging(name, log), scripts, ...others);
}

/** Eight lights, which `slowLights` takes 5 ms each to mount: more than one frame's budget. */
const lights = () => Array.from({ length: 8 }, () => createLightEntity('point'));

/** Registries whose worlds take 5 ms to draw each light, saying so in `log`: a scene's build is its drawing. */
function slowLights(log: string[]): WorldRegistries {
  const base = withoutPhysics(builtInRegistries());
  const systems = new Registry<ComponentTypeId, SystemDefinition>('system');
  for (const definition of base.systems.values()) {
    if (definition.id !== 'light') {
      systems.register(definition);
      continue;
    }
    systems.register({
      id: definition.id,
      create: () => {
        const system = definition.create();
        const mount = system.mount.bind(system);
        system.mount = (...args: Parameters<typeof mount>) => {
          log.push('light mounted');
          const until = performance.now() + 5;
          while (performance.now() < until) {
            // A heavy mount.
          }
          return mount(...args);
        };
        return system;
      },
    });
  }
  return { ...base, systems };
}

/*
 * Where a script is, as it asks `scenes.current`. It read `null` in the first
 * scene's `onStart`, and the name of the scene just left in every later one: a
 * level that restarted itself from `onStart` restarted the previous one, or
 * failed on `No scene "null"`.
 */
describe('scenes.current, as a script sees it', () => {
  function where(seen: [string, string | null][], held: SceneApi[]): ScriptClass {
    return class extends Behaviour {
      override onAwake() {
        seen.push(['awake', this.scenes?.current ?? null]);
      }

      override onStart() {
        seen.push(['start', this.scenes?.current ?? null]);
        if (this.scenes) held.push(this.scenes);
      }
    };
  }

  it('names the first scene from its first onAwake and onStart', async () => {
    const seen: [string, string | null][] = [];
    const scripts = new Map<AssetId, unknown>();
    const menu = running('Menu', where(seen, []), scripts);
    const game = gameOf({}, { scripts });

    await game.start('Menu', menu);

    expect(seen).toEqual([
      ['awake', 'Menu'],
      ['start', 'Menu'],
    ]);
    game.dispose();
  });

  it('names the scene moved to, not the one left, and each scene’s scripts their own', async () => {
    const seen: [string, string | null][] = [];
    const held: SceneApi[] = [];
    const type = where(seen, held);
    const scripts = new Map<AssetId, unknown>();
    const menu = running('Menu', type, scripts);
    const level = running('Level', type, scripts);
    const game = gameOf({ Level: level }, { scripts });
    await game.start('Menu', menu);
    seen.length = 0;

    await game.go('Level');

    expect(seen).toEqual([
      ['awake', 'Level'],
      ['start', 'Level'],
    ]);
    expect(game.current).toBe('Level');
    expect(held.map((scenes) => scenes.current)).toEqual(['Menu', 'Level']);
    game.dispose();
  });
});

describe('a game', () => {
  it('keeps one world across its switches, and says only the problems of the scene it runs', async () => {
    const game = gameOf({ A: scene('A'), B: scene('B') });
    await game.start('A', scene('A'));
    const world = assertDefined(game.world, 'the world');
    world.warn('A problem of A.');

    await game.go('B');

    expect(game.world).toBe(world);
    expect(world.warnings).not.toContain('A problem of A.');
    expect(world.warnings).toContain('No camera and no player controller; using a default view.');
    await game.go('A');
    expect(game.world).toBe(world);
    expect(world.scenes.map(({ name }) => name)).toEqual(['A']);
    game.dispose();
    expect(game.world).toBeNull();
  });

  it('takes the scene left down before it builds the next, with no loading scene', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    const a = logged('A', log, scripts);
    const b = logged('B', log, scripts, ...lights());
    const game = gameOf({ B: b }, { scripts, registries: slowLights(log) });
    await game.start('A', a);

    await game.go('B');

    expect(log.indexOf('A destroy')).toBeLessThan(log.indexOf('light mounted'));
    expect(log.slice(log.indexOf('A unload'))).toEqual([
      'A unload',
      'A destroy',
      ...Array.from({ length: 8 }, () => 'light mounted'),
      'B awake',
      'B start',
    ]);
    game.dispose();
  });

  it('runs a switch a script asks for in onUpdate once the frame is over', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    class Leaver extends Behaviour {
      override onUpdate() {
        log.push('leaving');
        void this.scenes?.go('B');
      }
    }
    const a = running('A', Leaver, scripts);
    const b = logged('B', log, scripts);
    const game = gameOf({ B: b }, { scripts });
    await game.start('A', a);

    // A scene that started or went inside the frame throws there.
    expect(() => game.update(STEP)).not.toThrow();
    expect(log).toEqual(['leaving']);

    await framesUntil(game, () => game.current === 'B');
    expect(log.slice(log.indexOf('B awake'), log.indexOf('B awake') + 2)).toEqual(['B awake', 'B start']);
    game.dispose();
  });

  it('shows its world on its view before the entry wakes, once across switches, and takes it off at dispose', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    const view = { show: (world: World | null) => log.push(world === null ? 'shown none' : 'shown the world'), compile: async () => {} };
    const game = gameOf({ B: logged('B', log, scripts) }, { scripts, view });
    await game.start('A', logged('A', log, scripts));
    await game.go('B');
    game.dispose();

    expect(log.filter((line) => line.startsWith('shown') || line.endsWith('awake'))).toEqual([
      'shown the world',
      'A awake',
      'B awake',
      'shown none',
    ]);
  });
});

/*
 * What a switch between two scenes keeps. A build's cache keeps nothing that
 * nothing holds, so a model two consecutive scenes share must never drop to
 * no holder between them: a load holds what the next scene needs from the
 * moment it has read it, and its scene holds it from then until its unload.
 */
describe('a switch between scenes', () => {
  const CRATE = fixedId('asset', 'crate');
  const LOADING = fixedId('scene', 'loading');

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A scene placing the crate. */
  function withCrate(name: string): SceneDoc {
    return scene(name, createEntity('Crate', [{ ...modelType.create(), assetId: CRATE }]));
  }

  /** A build's cache, keeping nothing idle, over the crate on the server. */
  function buildCache(server: ModelServer): AssetCache {
    return new AssetCache(builtInRegistries(), {
      resolver: { url: (id) => (id === CRATE ? server.url('crate.gltf') : null) },
      idleBudgetBytes: 0,
    });
  }

  it('fetches a model the two scenes share once', async () => {
    stubImages();
    const server = await serveModels();
    const assets = buildCache(server);
    const game = gameOf({ Level: withCrate('Level') }, { assets });
    await game.start('Menu', withCrate('Menu'));

    await game.go('Level');

    expect(server.requests('crate.gltf')).toBe(1);
    // The level holds it twice, and nothing else does: its scene, from its
    // read to its unload, and the object that draws it.
    expect(assets.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
    game.dispose();
    expect(assets.stats.held).toBe(0);
  });

  it('gives back what a load held when it is cancelled, or replaced by another', async () => {
    stubImages();
    const server = await serveModels();
    const assets = buildCache(server);
    const game = gameOf({ Level: withCrate('Level'), Empty: scene('Empty') }, { assets });
    await game.start('Menu', scene('Menu'));

    const level = game.load('Level');
    await level.ready;
    // Ready means in hand: held until the switch, which a Press Start may keep waiting.
    expect(assets.stats.held).toBe(1);
    level.cancel();
    expect(assets.stats.held).toBe(0);

    const first = game.load('Level');
    await first.ready;
    expect(assets.stats.held).toBe(1);
    const second = game.load('Empty');
    expect(assets.stats.held).toBe(0);

    await second.activate();
    expect(game.current).toBe('Empty');
    game.dispose();
  });

  it('puts the loading scene up without dropping what the target shares with the scene left', async () => {
    stubImages();
    const server = await serveModels();
    const assets = buildCache(server);
    const game = gameOf({ Level: withCrate('Level'), [LOADING]: scene('Loading') }, { assets, loadingScene: LOADING });
    await game.start('Menu', withCrate('Menu'));

    await framed(game, game.go('Level'));

    expect(server.requests('crate.gltf')).toBe(1);
    expect(game.current).toBe('Level');
    expect(assets.stats).toEqual({ entries: 1, held: 2, idleBytes: 0 });
    game.dispose();
  });
});

/*
 * What a scene's scripts may instantiate is held while the scene is loaded. A
 * prefab a script was given is drawn by nothing at start, and under a build's
 * idle budget of nothing its model would be freed a frame after its last
 * instance went and fetched again for the next: a spawner's every crate a
 * request.
 */
describe('what a scene can instantiate', () => {
  const CRATE_MODEL = fixedId('asset', 'crate-model');
  const CRATE = fixedId('asset', 'crate-prefab');

  class Spawner extends Behaviour {}

  /** Turns of the event loop, for a model a frame asked for to land. */

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is held from its scene’s read to its unload, and its model fetched once however many come and go', async () => {
    stubImages();
    const server = await serveModels();
    const registries = builtInRegistries();
    const assets = new AssetCache(registries, {
      resolver: { url: (id) => (id === CRATE_MODEL ? server.url('crate.gltf') : null) },
      idleBudgetBytes: 0,
    });
    const crate = createEntity('Crate', [{ ...modelType.create(), assetId: CRATE_MODEL }]);
    const prefab = { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE };
    // Named by a script property, as a spawner is given what it spawns.
    const spawner = withScript(createEntity('Spawner'), Spawner, { crate: CRATE });
    const game = gameOf(
      { Empty: scene('Empty') },
      { assets, scripts: bundleOf([spawner]), prefabs: new Map([[CRATE, prefab]]), registries: withoutPhysics(registries) },
    );
    await game.start('Level', scene('Level', spawner));

    expect(assets.stats.held).toBe(1);
    expect(server.requests('crate.gltf')).toBe(1);

    const world = assertDefined(game.world, 'the world');
    const scripts = assertDefined(worldScriptsOf(world), "the world's scripts");
    for (let round = 0; round < 10; round += 1) {
      const placed = assertDefined(scripts.instantiate(CRATE), 'a crate');
      game.update(STEP);
      await settled();
      placed.destroy();
      game.update(STEP);
      assets.beginFrame();
    }

    expect(assets.stats.held).toBe(1);
    expect(server.requests('crate.gltf')).toBe(1);

    await game.go('Empty');

    expect(assets.stats.held).toBe(0);
    game.dispose();
  });
});

describe('the sounds of a scene', () => {
  const HUM = fixedId('asset', 'hum');
  const TALK = fixedId('asset', 'talk');
  const speaker = (assetId: AssetId, playOnStart: boolean) =>
    createEntity('Speaker', [{ ...audioSourceType.create(), assetId, playOnStart, loop: true, spatialBlend: 0 }]);

  it('are decoded before the game shows it, so one that plays on start is heard from the first frame', async () => {
    const context = new FakeContext();
    const decode = context.decodeAudioData.bind(context);
    let decoded = (): void => {};
    const waiting = new Promise<void>((resolve) => {
      decoded = resolve;
    });
    context.decodeAudioData = async (file) => {
      await waiting;
      return decode(file);
    };
    const { assets, loads } = clipsOf({ [HUM]: { duration: 2 }, [TALK]: { duration: 60, loadMode: 'stream' } }, context);
    const game = gameOf({}, { assets });

    const started = game.start('Level', scene('Level', speaker(HUM, true), speaker(TALK, false)));
    await settled();
    expect(loads).toEqual([HUM]);
    expect(game.current).toBeNull();

    decoded();
    await started;
    // Its one microtask over, as the first frame comes.
    await settled();
    game.update(STEP);
    const world = assertDefined(game.world, 'the world');
    expect(audioOf(world)?.voices.map(({ state }) => state)).toEqual(['playing']);
    // Set to stream, and so read by its first play, which no scene waits for.
    expect(loads).toEqual([HUM]);
    game.dispose();
    expect(assets.stats.held).toBe(0);
  });

  it('shared with the scene a switch goes to are read once', async () => {
    const { assets, loads } = clipsOf({ [HUM]: { duration: 2 }, [TALK]: { duration: 2 } }, new FakeContext());
    const next = scene('Next', speaker(HUM, true), speaker(TALK, true));
    const game = gameOf({ Next: next, Empty: scene('Empty') }, { assets });
    await game.start('Level', scene('Level', speaker(HUM, true)));
    await game.go('Next');
    expect(loads).toEqual([HUM, TALK]);

    await game.go('Empty');
    game.update(STEP);
    expect(assets.stats.held).toBe(0);
    game.dispose();
  });

  it('start quiet in a game its host holds before its world is made, and are heard once it goes on', async () => {
    const { assets } = clipsOf({ [HUM]: { duration: 2 } }, new FakeContext());
    const game = gameOf({}, { assets });
    game.setSuspended(true);
    await game.start('Level', scene('Level', speaker(HUM, true)));
    await settled();
    const audio = assertDefined(audioOf(assertDefined(game.world, 'the world')), 'its audio');
    expect(audio.voices.map(({ state }) => state)).toEqual(['playing']);
    expect(audio.mixer.rootGain()).toBe(0);

    game.setSuspended(false);
    expect(audio.mixer.rootGain()).toBe(1);
    game.dispose();
  });
});

/*
 * A switch with the loading scene up builds the next scene over frames, behind
 * it, while it keeps playing: the spinner turns while the next level builds.
 */
describe('a switch behind the loading scene', () => {
  const LOADING = fixedId('scene', 'loading');

  function gameWith(log: string[]): Game {
    const scripts = new Map<AssetId, unknown>();
    return gameOf(
      {
        [LOADING]: logged('spinner', log, scripts),
        Level: logged('level', log, scripts, ...lights()),
        Other: logged('other', log, scripts),
      },
      { loadingScene: LOADING, registries: slowLights(log), scripts },
    );
  }

  it('plays the loading scene while the next builds over frames, then unloads it and starts the next', async () => {
    const log: string[] = [];
    const game = gameWith(log);
    await game.start('Menu', scene('Menu'));

    await framed(game, game.go('Level'));

    const first = log.indexOf('light mounted');
    const last = log.lastIndexOf('light mounted');
    expect(log.slice(first, last).filter((line) => line === 'spinner update').length).toBeGreaterThan(0);
    expect(log.slice(last + 1).filter((line) => line !== 'spinner update')).toEqual([
      'spinner unload',
      'spinner destroy',
      'level awake',
      'level start',
    ]);
    expect(game.current).toBe('Level');
    expect(assertDefined(game.world, 'the world').scenes.map(({ name }) => name)).toEqual(['level']);
    game.dispose();
  });

  it('drops a scene still building when another switch starts', async () => {
    const log: string[] = [];
    const game = gameWith(log);
    await game.start('Menu', scene('Menu'));
    const toLevel = game.go('Level');
    await framesUntil(game, () => log.includes('light mounted'));

    await framed(game, game.go('Other'));
    await toLevel;

    expect(game.current).toBe('Other');
    expect(log).not.toContain('level awake');
    expect(log.filter((line) => line === 'spinner unload')).toHaveLength(1);
    expect(log.slice(-2)).toEqual(['other awake', 'other start']);
    expect(assertDefined(game.world, 'the world').scenes.map(({ name }) => name)).toEqual(['other']);
    game.dispose();
  });

  it('compiles the target, built and hidden, before it is ready', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    let finish = (): void => {};
    const compiled: Object3D[] = [];
    const view = {
      show: () => {},
      compile: (root: Object3D) => {
        compiled.push(root);
        log.push(`compile (shown ${String(root.visible)})`);
        return new Promise<void>((resolve) => (finish = resolve));
      },
    };
    const game = gameOf(
      { [LOADING]: logged('spinner', log, scripts), Level: logged('level', log, scripts), Other: scene('Other') },
      { loadingScene: LOADING, scripts, view },
    );
    await game.start('Menu', scene('Menu'));
    expect(compiled).toEqual([]);

    const load = game.load('Level');
    let ready = false;
    void load.ready.then(() => (ready = true));
    await framesUntil(game, () => compiled.length === 1);
    for (let frame = 0; frame < 5; frame += 1) game.update(STEP);
    await Promise.resolve();
    expect(ready).toBe(false);
    expect(compiled[0]).toBe(assertDefined(game.world, 'the world').scenes.find(({ name }) => name === 'level')?.root);

    finish();
    await framed(game, load.activate());
    expect(log).toContain('compile (shown false)');
    expect(game.current).toBe('Level');
    game.dispose();
  });

  it('says a compile that fails, and shows the target anyway', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    const view = { show: () => {}, compile: () => Promise.reject(new Error('device lost')) };
    const game = gameOf({ [LOADING]: logged('spinner', log, scripts), Level: logged('level', log, scripts) }, {
      loadingScene: LOADING,
      scripts,
      view,
    });
    await game.start('Menu', scene('Menu'));
    const world = assertDefined(game.world, 'the world');
    const said = vi.spyOn(world, 'warn');

    await framed(game, game.go('Level'));

    expect(said).toHaveBeenCalledWith('The scene "level" could not be compiled ahead: device lost');
    expect(game.current).toBe('Level');
    game.dispose();
  });

  it('leaves no world when stopped while a scene builds', async () => {
    const log: string[] = [];
    const game = gameWith(log);
    await game.start('Menu', scene('Menu'));
    const toLevel = game.go('Level');
    await framesUntil(game, () => log.includes('light mounted'));

    game.dispose();
    await toLevel;
    game.update(STEP);

    expect(game.world).toBeNull();
    expect(game.current).toBeNull();
    expect(log).toContain('spinner destroy');
    expect(log).not.toContain('level awake');
  });
});

/*
 * Scenes loaded beside the active one: a HUD, a persistent manager, a level's
 * streamed part. Built over frames while the level plays, started without
 * becoming active, and left in place by a switch, which replaces the active
 * scene alone.
 */
describe('an additive scene', () => {
  const HUM = fixedId('asset', 'hum');

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A script counting its updates into `counted`. */
  function counting(counted: { updates: number }): ScriptClass {
    return class extends Behaviour {
      override onUpdate() {
        counted.updates += 1;
      }
    };
  }

  it('builds while the level plays, starts beside it, and outlives a switch, its script and its sound going on', async () => {
    const log: string[] = [];
    const counted = { updates: 0 };
    const scripts = new Map<AssetId, unknown>();
    const speaker = createEntity('Speaker', [
      { ...audioSourceType.create(), assetId: HUM, playOnStart: true, loop: true, spatialBlend: 0 },
    ]);
    const hud = running('HUD', counting(counted), scripts, speaker);
    const level = running('Level', logging('level', log), scripts);
    const game = new Game({
      time: new StudioTime(),
      source: { read: async (name) => structuredClone(name === 'HUD' ? hud : scene('B')) },
      registries: withoutPhysics(builtInRegistries()),
      scripts,
      assets: clipsOf({ [HUM]: { duration: 2 } }, new FakeContext()).assets,
      settings: noOverrides(),
    });
    await game.start('Level', level);
    const world = assertDefined(game.world, 'the world');

    const loading = game.load('HUD', { additive: true });
    await framed(game, loading.ready);

    // Built, and nothing of it running yet: the level played meanwhile.
    expect(log).toContain('level update');
    expect(counted.updates).toBe(0);
    expect(world.scenes.map(({ name, started }) => [name, started])).toEqual([
      ['Level', true],
      ['HUD', false],
    ]);

    await loading.activate();
    await framesUntil(game, () => counted.updates > 2);
    expect(world.activeScene?.name).toBe('Level');
    expect(game.current).toBe('Level');
    expect(audioOf(world)?.voices.map(({ state }) => state)).toEqual(['playing']);

    await game.go('B');
    const before = counted.updates;
    await framesUntil(game, () => counted.updates > before + 2);

    expect(game.world).toBe(world);
    expect(world.scenes.map(({ name }) => name)).toEqual(['HUD', 'B']);
    expect(world.activeScene?.name).toBe('B');
    expect(log).toContain('level destroy');
    expect(audioOf(world)?.voices.map(({ state }) => state)).toEqual(['playing']);
    game.dispose();
  });

  it('is compiled before it is ready; a switch with no loading scene and the entry are not', async () => {
    const compiled: string[] = [];
    const view = {
      show: () => {},
      compile: async (root: Object3D) => {
        compiled.push(game.world?.scenes.find((loaded) => loaded.root === root)?.name ?? 'unknown');
      },
    };
    const game = gameOf({ HUD: scene('hud'), B: scene('B') }, { view });
    await game.start('A', scene('A'));
    await game.go('B');
    expect(compiled).toEqual([]);

    const hud = game.load('HUD', { additive: true });
    await framed(game, hud.ready);
    expect(compiled).toEqual(['hud']);
    game.dispose();
  });

  it('is unloaded once the frame is over, its scripts hearing it; the active scene is refused, and a scene not loaded resolves', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    const asked = { unload: '' };
    class Unloader extends Behaviour {
      override onUpdate() {
        if (asked.unload === '') return;
        void this.scenes?.unload(asked.unload);
        asked.unload = '';
      }
    }
    const level = running('Level', Unloader, scripts);
    const game = gameOf({ HUD: logged('hud', log, scripts) }, { scripts });
    await game.start('Level', level);
    const world = assertDefined(game.world, 'the world');
    const hud = game.load('HUD', { additive: true });
    await framed(game, hud.ready);
    await hud.activate();

    asked.unload = 'HUD';
    // A scene that went inside the frame throws there.
    expect(() => game.update(STEP)).not.toThrow();
    expect(world.scenes.map(({ name }) => name)).toEqual(['Level', 'hud']);
    await framesUntil(game, () => world.scenes.length === 1);
    expect(log.slice(-2)).toEqual(['hud unload', 'hud destroy']);

    await game.unload('Level');
    await game.unload('Level');
    expect(world.scenes.map(({ name }) => name)).toEqual(['Level']);
    expect(world.warnings.filter((warning) => warning.includes('"Level"'))).toEqual([
      'The active scene "Level" cannot be unloaded: a switch replaces it.',
    ]);
    await expect(game.unload('Nowhere')).resolves.toBeUndefined();
    game.dispose();
  });

  it('is loaded once, its handle handed back, and refused when it shares an entity id with a scene of the world', async () => {
    const hud = scene('HUD', createEntity('Score'));
    const copy = { ...structuredClone(hud), id: createSceneId(), name: 'HUD copy' };
    const game = gameOf({ HUD: hud, 'HUD copy': copy });
    await game.start('Level', scene('Level'));
    const world = assertDefined(game.world, 'the world');

    const first = game.load('HUD', { additive: true });
    expect(game.load('HUD', { additive: true })).toBe(first);
    await framed(game, first.ready);
    await first.activate();
    expect(game.load('HUD', { additive: true })).toBe(first);

    const refused = game.load('HUD copy', { additive: true });
    await expect(refused.ready).rejects.toThrow(/its entity "Score"/);
    expect(world.warnings.some((warning) => warning.includes('Scene "HUD copy" was not loaded'))).toBe(true);
    expect(world.scenes.map(({ name }) => name)).toEqual(['Level', 'HUD']);
    game.dispose();
  });
});

/*
 * The project's persistent scenes: loaded by the game beside its entry, started
 * before it, and kept by every switch — a HUD, a music manager, authored once
 * as a scene rather than copied into each level.
 */
describe('persistent scenes', () => {
  const CRATE = fixedId('asset', 'crate');
  const LOADING = fixedId('scene', 'loading');

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Each scene, readable by its id and by its name. */
  function library(...scenes: readonly SceneDoc[]): Record<string, SceneDoc> {
    return Object.fromEntries(scenes.flatMap((doc) => [[doc.id, doc], [doc.name, doc]]));
  }

  /** An entry with a camera and a light: whatever the world then says of either is a persistent scene's doing. */
  function lit(name: string, log: string[], scripts: Map<AssetId, unknown>): SceneDoc {
    return logged(name, log, scripts, createCameraEntity(), createLightEntity('directional'));
  }

  const names = (world: World) => world.scenes.map(({ name, started }) => [name, started]);

  /** A cache whose holds are counted as they are taken and given back, nothing fetched. */
  function countedHolds() {
    const counts = { taken: 0, released: 0 };
    vi.spyOn(AssetCache.prototype, 'preload').mockImplementation(() => {
      counts.taken += 1;
      return { ready: Promise.resolve(), dispose: () => void (counts.released += 1) };
    });
    return { assets: new AssetCache(builtInRegistries(), { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }), counts };
  }

  it('loads them after the entry, in order, and starts each before it, saying nothing of the world for them', async () => {
    const log: string[] = [];
    const scripts = new Map<AssetId, unknown>();
    const hud = logged('HUD', log, scripts);
    const music = logged('Music', log, scripts);
    const game = gameOf(library(hud, music), { scripts, persistent: [hud.id, music.id] });

    await game.start('Level', lit('Level', log, scripts));
    const world = assertDefined(game.world, 'the world');

    expect(log.slice(0, 6)).toEqual(['HUD awake', 'HUD start', 'Music awake', 'Music start', 'Level awake', 'Level start']);
    expect(names(world)).toEqual([
      ['Level', true],
      ['HUD', true],
      ['Music', true],
    ]);
    expect(world.activeScene?.name).toBe('Level');
    expect(game.current).toBe('Level');
    expect(world.warnings).toEqual([]);
    game.dispose();
  });

  it('keeps them across a switch, with no loading scene and behind one, their scripts going on', async () => {
    for (const loadingScene of [undefined, LOADING]) {
      const log: string[] = [];
      const scripts = new Map<AssetId, unknown>();
      const hud = logged('HUD', log, scripts);
      const game = gameOf(library(hud, scene('B'), { ...scene('Loading'), id: LOADING }), {
        scripts,
        persistent: [hud.id],
        ...(loadingScene === undefined ? {} : { loadingScene }),
      });
      await game.start('A', scene('A'));
      const world = assertDefined(game.world, 'the world');

      await framed(game, game.go('B'));
      log.length = 0;
      await framesUntil(game, () => log.includes('HUD update'));

      expect(names(world)).toEqual([
        ['HUD', true],
        ['B', true],
      ]);
      expect(game.current).toBe('B');
      expect(log).not.toContain('HUD destroy');
      game.dispose();
    }
  });

  it('is unloaded by a script as an additive scene, and handed back by an additive load', async () => {
    const hud = scene('HUD');
    const game = gameOf(library(hud), { persistent: [hud.id] });
    await game.start('A', scene('A'));
    const world = assertDefined(game.world, 'the world');

    const handed = game.load(hud.id, { additive: true });
    expect(game.load('HUD', { additive: true })).toBe(handed);
    await expect(handed.ready).resolves.toBeUndefined();
    expect(handed.progress).toBe(1);

    await game.unload('HUD');
    expect(names(world)).toEqual([['A', true]]);
    game.dispose();
  });

  it('loads a scene listed twice once', async () => {
    const hud = scene('HUD');
    const game = gameOf(library(hud), { persistent: [hud.id, hud.id] });
    await game.start('A', scene('A'));
    expect(assertDefined(game.world, 'the world').scenes.map(({ name }) => name)).toEqual(['A', 'HUD']);
    game.dispose();
  });

  it('runs the entry listed once, as the active scene: said, replaced by a switch, restarted by a go', async () => {
    const hub = scene('Hub');
    const game = gameOf(library(hub, scene('B')), { persistent: [hub.id] });
    await game.start(hub.id, structuredClone(hub));
    const world = assertDefined(game.world, 'the world');

    expect(names(world)).toEqual([['Hub', true]]);
    expect(world.activeScene?.name).toBe('Hub');
    expect(world.warnings).toContain(
      'Scene "Hub" is persistent and the entry: it runs as the active scene, and the first switch replaces it.',
    );

    await game.go('B');
    expect(names(world)).toEqual([['B', true]]);
    await game.go(hub.id);
    expect(names(world)).toEqual([['Hub', true]]);
    await game.go(hub.id);
    expect(names(world)).toEqual([['Hub', true]]);
    game.dispose();
  });

  it('keeps the loading scene listed loaded, and a switch goes straight over: said', async () => {
    const fade = { ...scene('Fade'), id: LOADING };
    const game = gameOf(library(fade, scene('B')), { persistent: [LOADING], loadingScene: LOADING });
    await game.start('A', scene('A'));
    const world = assertDefined(game.world, 'the world');
    expect(world.warnings).toContain(
      'Scene "Fade" is persistent, so it is not shown as the loading scene: switches go straight to their scene.',
    );

    const changed: string[] = [];
    game.onSceneChanged = (asked) => changed.push(asked);
    await game.go('B');

    expect(changed).toEqual(['B']);
    expect(names(world)).toEqual([
      ['Fade', true],
      ['B', true],
    ]);
    game.dispose();
  });

  it('starts without one sharing an entity id with the entry or an earlier one, or unreadable, each said and named, its holds given back', async () => {
    const { assets, counts } = countedHolds();
    const ground = createEntity('Ground');
    const score = createEntity('Score');
    const entry = scene('Level', ground);
    const hud = scene('HUD', score);
    const crate = createEntity('Crate', [{ ...modelType.create(), assetId: CRATE }]);
    const clash = scene('Clash', { entity: { ...ground.entity }, components: [] }, crate);
    const twin = scene('HUD twin', { entity: { ...score.entity }, components: [] });
    const gone = fixedId('scene', 'gone');
    const game = gameOf(library(clash, hud, twin), { assets, persistent: [clash.id, hud.id, gone, twin.id] });

    await game.start('Level', entry);
    const world = assertDefined(game.world, 'the world');

    expect(names(world)).toEqual([
      ['Level', true],
      ['HUD', true],
    ]);
    expect(world.activeScene?.name).toBe('Level');
    expect(world.warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Scene "Clash" was not loaded: its entity "Ground" \(.+\) is in scene "Level" too\.$/),
        `The persistent scene "${gone}" could not be read: No scene "${gone}".`,
        expect.stringMatching(/^Scene "HUD twin" was not loaded: its entity "Score" \(.+\) is in scene "HUD" too\.$/),
      ]),
    );
    expect(counts).toEqual({ taken: 1, released: 1 });
    game.dispose();
  });

  it('refuses a switch the scenes that stay refuse before it leaves, with no loading scene and behind one; a restart is no refusal', async () => {
    for (const loadingScene of [undefined, LOADING]) {
      const log: string[] = [];
      const scripts = new Map<AssetId, unknown>();
      const score = createEntity('Score');
      const hud = scene('HUD', score);
      const a = logged('A', log, scripts);
      const changed: string[] = [];
      const game = gameOf(library(hud, a, scene('Clash', { entity: { ...score.entity }, components: [] }), { ...scene('Loading'), id: LOADING }), {
        scripts,
        persistent: [hud.id],
        ...(loadingScene === undefined ? {} : { loadingScene }),
      });
      await game.start('A', structuredClone(a));
      const world = assertDefined(game.world, 'the world');
      game.onSceneChanged = (asked) => changed.push(asked);

      await expect(framed(game, game.go('Clash'))).rejects.toThrow(/"Clash".*"Score".*"HUD"/);
      await expect(framed(game, game.go(hud.id))).rejects.toThrow('Scene "HUD" is already loaded.');

      expect(changed).toEqual([]);
      expect(names(world)).toEqual([
        ['A', true],
        ['HUD', true],
      ]);
      expect(world.activeScene?.name).toBe('A');
      expect(game.current).toBe('A');
      expect(world.warnings).toEqual(
        expect.arrayContaining([expect.stringMatching(/^Scene "Clash" was not loaded/), 'Scene "HUD" is already loaded.']),
      );
      log.length = 0;
      await framesUntil(game, () => log.includes('A update'));
      expect(log).not.toContain('A destroy');

      await framed(game, game.go('A'));
      expect(names(world)).toEqual([
        ['HUD', true],
        ['A', true],
      ]);
      game.dispose();
    }
  });

  it('refuses a switch at its activation when the world changed after it was ready', async () => {
    const shared = createEntity('Shared');
    const game = gameOf(library(scene('B', shared), scene('Side', { entity: { ...shared.entity }, components: [] })));
    await game.start('A', scene('A'));
    const world = assertDefined(game.world, 'the world');

    const toB = game.load('B');
    await toB.ready;
    const side = game.load('Side', { additive: true });
    await framed(game, side.ready);
    await side.activate();

    await expect(toB.activate()).rejects.toThrow(/"B".*"Shared".*"Side"/);
    expect(names(world)).toEqual([
      ['A', true],
      ['Side', true],
    ]);
    expect(game.current).toBe('A');
    game.dispose();
  });

  it('follow an asset reloaded, as the active scene does, and so does a scene built behind the loading scene', async () => {
    const SLAB = fixedId('asset', 'slab');
    // The slab's height, as its settings make it.
    const height = { current: 1 };
    vi.spyOn(AssetCache.prototype, 'holdModel').mockImplementation(() => {
      const size = height.current;
      return {
        object: new Promise<Object3D>((resolve) => {
          setTimeout(() => resolve(new Group().add(new Mesh(new BoxGeometry(1, size, 1)))), 0);
        }),
        dispose: () => {},
      };
    });
    // What a scene holds is not what this is about: the model's loads are the mock's.
    vi.spyOn(AssetCache.prototype, 'preload').mockReturnValue({ ready: Promise.resolve(), dispose: () => {} });
    const assets = new AssetCache(builtInRegistries(), { resolver: { url: () => 'file:///slab.glb' }, idleBudgetBytes: 0 });
    const slab = (name: string) => createEntity(name, [{ ...modelType.create(), assetId: SLAB }]);
    const hudSlab = slab('HUD slab');
    const aSlab = slab('A slab');
    const bSlab = slab('B slab');
    const hud = scene('HUD', hudSlab);
    const game = gameOf(library(hud, scene('B', bSlab), { ...scene('Loading'), id: LOADING }), {
      assets,
      persistent: [hud.id],
      loadingScene: LOADING,
    });
    await game.start('A', scene('A', aSlab));
    const world = assertDefined(game.world, 'the world');
    const heightOf = ({ entity }: EntityTemplate) => {
      const object = world.binder.getObject(entity.id);
      return object === undefined ? null : new Box3().setFromObject(object).getSize(new Vector3()).y;
    };
    const landed = () => framesUntil(game, () => [hudSlab, aSlab].every((template) => heightOf(template) === height.current));

    await landed();
    height.current = 3;
    game.reloadAsset(SLAB);
    await landed();

    const toB = game.load('B');
    await framed(game, toB.ready);
    expect(heightOf(bSlab)).toBe(3);
    height.current = 5;
    game.reloadAsset(SLAB);
    await framesUntil(game, () => heightOf(hudSlab) === 5 && heightOf(bSlab) === 5);
    expect(world.scenes.find(({ name }) => name === 'B')?.started).toBe(false);

    await toB.activate();
    expect(heightOf(bSlab)).toBe(5);
    expect(heightOf(hudSlab)).toBe(5);
    game.dispose();
  });

  it('gives back what the reads held when stopped during its start', async () => {
    const { assets, counts } = countedHolds();
    const hud = scene('HUD', createEntity('Crate', [{ ...modelType.create(), assetId: CRATE }]));
    let open = (): void => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const game = gameOf({}, {
      assets,
      persistent: [hud.id],
      source: {
        read: async () => {
          await gate;
          return structuredClone(hud);
        },
      },
    });

    const starting = game.start('A', scene('A'));
    game.dispose();
    await starting;
    open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(game.world).toBeNull();
    expect(counts).toEqual({ taken: 1, released: 1 });
  });
});

describe('the data between scenes', () => {
  it('is set in one scene, read in the next, and goes with the game', async () => {
    const read: unknown[] = [];
    const scripts = new Map<AssetId, unknown>();
    class Writer extends Behaviour {
      override onStart() {
        this.scenes?.data.set('score', 3);
      }
    }
    class Reader extends Behaviour {
      override onStart() {
        read.push(this.scenes?.data.get('score'));
      }
    }
    const a = running('A', Writer, scripts);
    const game = gameOf({ B: running('B', Reader, scripts) }, { scripts });
    await game.start('A', a);

    await game.go('B');

    expect(read).toEqual([3]);
    expect(game.data.get('score')).toBe(3);
    game.dispose();
    expect(game.data.size).toBe(0);
  });
});
