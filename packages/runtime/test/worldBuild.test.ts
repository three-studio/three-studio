import {
  assertDefined,
  createEntity,
  createSceneId,
  fixedId,
  noOverrides,
  type AssetId,
  type ComponentTypeId,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import { Box3, Vector3, type Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { beaconType, boxEntity, eyeEntity, relayAt } from '../../../test/samples/core';
import { heightOf } from '../../../test/samples/runtime';
import { nest, sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER, type AssetResolver } from '../src/assets/AssetResolver';
import { Behaviour } from '../src/scripting/ScriptApi';
import { StudioTime } from '../src/time/StudioTime';
import type { LoadedScene } from '../src/world/scenes';
import { World, type SubsystemDefinition, type WorldOptions } from '../src/world/World';
import { filesOf, signalFiles, stubFiles } from './assetFixtures';
import { sampledRegistries, subsystemsOf } from './registries';
import { bundleOf, withScript } from './worldRig';

/*
 * A scene built into a running world over frames: its entities synced one at
 * a time as frames come, each after its parent, hidden under its own root;
 * ready once what it loads has landed; and nothing of it mounted, drawn or
 * run until it is started.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const STEP = 1 / 60;
const HORN = fixedId('asset', 'horn');

/** A beacon that names this signal, its file asked for as it mounts. */
const beaconOf = (signalId: AssetId, name = 'Beacon'): EntityTemplate => createEntity(name, [{ ...beaconType.create(), signalId }]);

/** A build's cache, keeping nothing idle, over the horn's file alone. */
function hornCache(): AssetCache {
  const registries = sampledRegistries();
  return new AssetCache(registries, {
    resolver: filesOf(registries, (id) => (id === HORN ? 'file:///horn.signal' : null)),
    idleBudgetBytes: 0,
  });
}

/** A subsystem mounting `mounts` that logs what it is handed and when it starts. */
function recording(log: string[], mounts: readonly ComponentTypeId[]): SubsystemDefinition {
  return {
    id: fixedId('subsystem', 'recording'),
    order: 100,
    mounts,
    create: () => ({
      mount: (entityId, component) => void log.push(`mount ${entityId}:${component.type}`),
      patch: (entityId, previous, next) =>
        void log.push(`patch ${entityId}:${previous === next ? 'itself' : next.type}`),
      start: () => void log.push('started'),
      dispose() {},
    }),
  };
}

/** The options of a world run by the kernel's subsystems, the samples' and then these. */
function optionsFor(
  definitions: readonly SubsystemDefinition[],
  assets?: AssetCache,
  resolver: AssetResolver = NULL_ASSET_RESOLVER,
): WorldOptions {
  const registries = sampledRegistries();
  const subsystems = subsystemsOf([...registries.subsystems.values(), ...definitions]);
  return {
    time: new StudioTime(),
    registries: { ...registries, subsystems },
    assets: assets ?? new AssetCache(registries, { resolver, idleBudgetBytes: 0 }),
    settings: noOverrides(),
  };
}

/** A running world with no scene, and these entities loaded into it with a budget of nothing: one a frame. */
async function building(
  options: WorldOptions,
  templates: readonly EntityTemplate[],
): Promise<{ world: World; scene: LoadedScene }> {
  const world = await World.play(options);
  onTestFinished(() => world.dispose());
  return { world, scene: world.loadScene(sceneWith(templates), { buildBudgetMs: 0 }) };
}

function isUnder(object: Object3D, ancestor: Object3D | undefined): boolean {
  for (let at: Object3D | null = object; at !== null; at = at.parent) if (at === ancestor) return true;
  return false;
}

/** Turns of the event loop, for what a frame started to land. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a scene built over frames', () => {
  it('builds one entity a frame while the running scene plays on, and mounts, draws, claims and runs none of it before its start', async () => {
    // 250 roots, each with a chain of three below it, and a beacon, a main
    // eye, a box and a script among them: 1 004 entities.
    const templates: EntityTemplate[] = [];
    for (let root = 0; root < 250; root += 1) {
      const chain = [0, 1, 2, 3].map((depth) => createEntity(`E${root}.${depth}`, []));
      chain.reduce((parent, child) => {
        nest(parent, child);
        return child;
      });
      templates.push(...chain);
    }
    const loads = stubFiles({ manual: true });
    const beacon = beaconOf(HORN);
    const camera = eyeEntity(true);
    const log: string[] = [];
    const arrival = withScript(
      createEntity('Arrival'),
      class extends Behaviour {
        override onAwake() {
          log.push('arrival awake');
        }
      },
    );
    const box = boxEntity();
    templates.push(beacon, camera, box, arrival);
    let updates = 0;
    const runner = withScript(
      createEntity('Runner'),
      class extends Behaviour {
        override onUpdate() {
          updates += 1;
        }
      },
    );
    const faller = relayAt([0, 100, 0]);
    const options = optionsFor([recording(log, ['sample.beacon', 'sample.box'])], undefined, signalFiles());
    const world = await World.play({ ...options, bundles: bundleOf([runner, arrival]) });
    onTestFinished(() => world.dispose());
    const running = world.loadScene(sceneWith([runner, faller]));
    await running.ready;
    world.setActiveScene(running);
    world.startScene(running);
    log.length = 0;
    const height = () => heightOf(world, faller.entity.id) ?? Number.NaN;

    // An id of its own: a world loads a scene once.
    const scene = world.loadScene({ ...sceneWith(templates), id: createSceneId() }, { buildBudgetMs: 0 });
    let ready = false;
    void scene.ready.then(() => {
      ready = true;
    });
    const miscounted: number[] = [];
    const misplaced: string[] = [];
    const stalled: number[] = [];
    for (let frame = 1; frame <= templates.length; frame += 1) {
      const before = height();
      world.frame(STEP);
      if (!(height() < before) || updates !== frame) stalled.push(frame);
      const { entity } = assertDefined(templates[frame - 1], 'the entity built');
      const parent = entity.parent === null ? scene.root : world.binder.getObject(entity.parent);
      if (world.binder.getObject(entity.id)?.parent !== parent) misplaced.push(`${entity.name} at frame ${frame}`);
      if (templates.filter(({ entity }) => world.binder.getObject(entity.id) !== undefined).length !== frame) {
        miscounted.push(frame);
      }
    }
    world.frame(STEP);
    await settled();

    expect(miscounted).toEqual([]);
    expect(misplaced).toEqual([]);
    expect(stalled).toEqual([]);
    // Built, its signal still in flight.
    expect(ready).toBe(false);
    expect(scene.root.visible).toBe(false);
    expect(world.document.entities.has(camera.entity.id)).toBe(false);
    expect(isUnder(world.cameras.active, world.binder.getObject(camera.entity.id))).toBe(false);
    expect(log).toEqual([]);

    assertDefined(loads[0], 'the horn’s load').land();
    await scene.ready;
    world.startScene(scene);

    expect(log).toEqual([
      `mount ${beacon.entity.id}:sample.beacon`,
      `mount ${box.entity.id}:sample.box`,
      'arrival awake',
      'started',
    ]);
    expect(scene.root.visible).toBe(true);
    expect(isUnder(world.cameras.active, world.binder.getObject(camera.entity.id))).toBe(true);
  });

  it('mounts nothing and makes no behaviour before it is started, and both once it is', async () => {
    const log: string[] = [];
    class Arrival extends Behaviour {
      override onAwake() {
        log.push('awake');
      }

      override onStart() {
        log.push('start');
      }

      override onUpdate() {
        log.push('script update');
      }
    }
    const holder = withScript(createEntity('Holder'), Arrival);
    const options = optionsFor([recording(log, ['sample.runner'])]);
    const { world, scene } = await building({ ...options, bundles: bundleOf([holder]) }, [holder]);

    for (let frame = 0; frame < 3; frame += 1) world.frame(STEP);
    await scene.ready;
    world.frame(STEP);
    expect(log).toEqual([]);

    world.startScene(scene);
    expect(log).toEqual([`mount ${holder.entity.id}:sample.runner`, 'awake', 'start', 'started']);
    world.frame(STEP);
    expect(log).toContain('script update');
  });

  it('is ready once its files have landed, and mounts what names them at its start as they landed', async () => {
    const loads = stubFiles({ manual: true });
    const beacon = beaconOf(HORN);
    const log: string[] = [];
    const options = optionsFor([recording(log, ['sample.beacon'])], undefined, signalFiles());
    const { world, scene } = await building(options, [beacon]);
    let ready = false;
    void scene.ready.then(() => {
      ready = true;
    });

    world.frame(STEP);
    world.frame(STEP);
    await settled();
    expect(ready).toBe(false);

    assertDefined(loads[0], 'the horn’s load').land();
    await scene.ready;
    world.frame(STEP);
    expect(log).toEqual([]);

    world.startScene(scene);
    expect(log).toEqual([`mount ${beacon.entity.id}:sample.beacon`, 'started']);
  });

  it('rejects its ready when unloaded while it builds, and gives back what it held', async () => {
    stubFiles();
    const assets = hornCache();
    const beacon = beaconOf(HORN);
    const { world, scene } = await building(optionsFor([], assets), [beacon, boxEntity()]);

    world.frame(STEP);
    expect(assets.stats.held).toBe(1);
    world.unloadScene(scene);

    await expect(scene.ready).rejects.toThrow(/unloaded/);
    expect(world.binder.getObject(beacon.entity.id)).toBeUndefined();
    expect(world.scenes).toEqual([]);
    expect(assets.stats.held).toBe(0);
  });

  it('rejects its ready when its world is disposed before it, and gives back what it held', async () => {
    stubFiles();
    const assets = hornCache();
    const { world, scene } = await building(optionsFor([], assets), [beaconOf(HORN)]);

    world.frame(STEP);
    expect(assets.stats.held).toBe(1);
    world.dispose();

    await expect(scene.ready).rejects.toThrow(/disposed/);
    expect(assets.stats.held).toBe(0);
  });
});

describe('Play’s world, built at once', () => {
  it('asks for its scene’s files while a subsystem it needs starts', async () => {
    // A solver in WebAssembly is slow to start: asked for after it, a model
    // waited for both.
    const loads = stubFiles();
    const assets = hornCache();
    let release = (): void => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: SubsystemDefinition = {
      id: fixedId('subsystem', 'slow'),
      order: 100,
      mounts: ['sample.beacon'],
      create: () => ({ prepare: () => released, dispose() {} }),
    };

    const playing = World.play({ ...optionsFor([slow], assets), document: sceneWith([beaconOf(HORN)]) });
    let waited = 0;
    while (loads.length === 0 && waited < 200) {
      await settled();
      waited += 1;
    }
    const requestedMeanwhile = loads.length;
    release();
    const world = await playing;
    onTestFinished(() => world.dispose());

    expect(requestedMeanwhile).toBe(1);
    expect(loads).toHaveLength(1);
    expect(assets.stats.held).toBe(1);
  });
});

describe('an asset reloaded in a running world', () => {
  it('mounts again what names it, its drawing new, and leaves what names another alone', async () => {
    const BELL = fixedId('asset', 'bell');
    // The horn's level, which its beacon is as tall as: 1 at first, 3 once applied.
    const levels = new Map([[HORN, 1]]);
    const loads = stubFiles();
    const horn = beaconOf(HORN, 'Horn');
    const bell = beaconOf(BELL, 'Bell');
    const passes: (readonly EntityId[])[] = [];
    const watching: SubsystemDefinition = {
      id: fixedId('subsystem', 'watching'),
      order: 100,
      create: () => ({ settle: (entities) => void passes.push([...entities]), dispose() {} }),
    };
    const options = optionsFor([watching], undefined, signalFiles(levels));
    const world = await World.play({ ...options, document: sceneWith([horn, bell]) });
    onTestFinished(() => world.dispose());
    const heightOfHorn = () => {
      const object = assertDefined(world.binder.getObject(horn.entity.id), 'the horn');
      return new Box3().setFromObject(object).getSize(new Vector3()).y;
    };
    expect(heightOfHorn()).toBe(1);
    passes.length = 0;

    levels.set(HORN, 3);
    options.assets.invalidate(HORN);
    world.reloadAsset(HORN);
    // A pass once it is mounted again, and one once its file has landed.
    world.frame(STEP);
    await settled();
    world.frame(STEP);

    expect(loads.map(({ url }) => url)).toEqual(['file:///horn.signal', 'file:///bell.signal', 'file:///horn.signal']);
    expect(heightOfHorn()).toBe(3);
    expect(passes).toEqual([[horn.entity.id], [horn.entity.id]]);
  });

  it('is refused by the edit view’s world, whose binder the editor’s projection drives', () => {
    const world = World.edit({ ...optionsFor([]), document: sceneWith([]) });
    onTestFinished(() => world.dispose());
    expect(() => world.reloadAsset(HORN)).toThrow(/reloadAsset/);
  });
});
