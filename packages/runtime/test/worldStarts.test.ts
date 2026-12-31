import {
  createEntity,
  createSceneId,
  fixedId,
  noOverrides,
  prefabKind,
  type ComponentDoc,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { beaconType, relayType } from '../../../test/samples/core';
import { held, prefabWith, sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { Game } from '../src/game/Game';
import type { Message } from '../src/scripting/Entity';
import { Behaviour } from '../src/scripting/ScriptApi';
import { StudioTime } from '../src/time/StudioTime';
import type { LoadedScene } from '../src/world/scenes';
import { World, type SubsystemDefinition, type WorldOptions } from '../src/world/World';
import { sampledRegistries, subsystemsOf } from './registries';
import { bundleOf, standInForTheBrowser, takeTheBrowserBack, withScript } from './worldRig';

/*
 * A subsystem with something to start before its first component — a solver in
 * WebAssembly —, and who waits for it. A scene that holds one of its components,
 * or can place one, is ready once it has started. One that nothing announced, a
 * script's own making, holds the world's frames until then: no script sees a
 * frame in which its entity is there and what simulates it is not.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const STEP = 1 / 60;
const LAMP = fixedId('asset', 'lamp-prefab');
const REFUSED = 'No WebAssembly here.';

/** A subsystem that starts when a test says so, writing in `log` when it is asked to and what it is handed. */
function slowly(log: string[]): { readonly definition: SubsystemDefinition; start(): void; fail(): void } {
  let start = (): void => {};
  let fail = (_cause: Error): void => {};
  const started = new Promise<void>((resolve, reject) => {
    start = resolve;
    fail = reject;
  });
  return {
    definition: {
      id: fixedId('subsystem', 'slow'),
      order: 20,
      mounts: [beaconType.id, relayType.id],
      create: () => ({
        prepare() {
          log.push('asked');
          return started;
        },
        mount: (_entityId, component) => void log.push(`mount ${component.type}`),
        unmount: (_entityId, component) => void log.push(`unmount ${component.type}`),
        dispose() {},
      }),
    },
    start: () => start(),
    fail: () => fail(new Error(REFUSED)),
  };
}

/** An entity running a script that writes its hooks in `log`, under `name`. */
function saying(log: string[], name: string, ...components: readonly ComponentDoc[]): EntityTemplate {
  return withScript(
    createEntity(name, [...components]),
    class extends Behaviour {
      override onAwake() {
        log.push(`${name} awake`);
      }

      override onMessage({ name: said }: Message) {
        log.push(`${name} hears ${said}`);
      }

      override onUpdate() {
        log.push(`${name} update`);
      }

      override onDestroy() {
        log.push(`${name} destroy`);
      }
    },
  );
}

/** An entity whose script places the lamp in its first update, named in its text alone, and greets it. */
function placing(): EntityTemplate {
  return withScript(
    createEntity('Placer'),
    class extends Behaviour {
      private placed = false;

      override onUpdate() {
        if (this.placed) return;
        this.placed = true;
        this.world.instantiate(LAMP)?.find('sample.beacon')?.send('hello');
      }
    },
  );
}

/** What a world of the kernel's subsystems, the samples' and `slow` is made with, its one prefab a lamp holding a beacon. */
function optionsFor(slow: SubsystemDefinition, lamp: EntityTemplate, scripted: readonly EntityTemplate[] = []): WorldOptions {
  const base = sampledRegistries();
  const prefab = { ...prefabWith('Lamp', [lamp], lamp.entity.id), id: LAMP };
  return {
    time: new StudioTime(),
    registries: { ...base, subsystems: subsystemsOf([...base.subsystems.values(), slow]) },
    assets: new AssetCache(base, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
    libraries: new Map([held(prefabKind, new Map([[LAMP, prefab]]))]),
    bundles: bundleOf([lamp, ...scripted]),
  };
}

async function playing(...args: Parameters<typeof optionsFor>): Promise<World> {
  const world = await World.play(optionsFor(...args));
  onTestFinished(() => world.dispose());
  return world;
}

const beacon = (): EntityTemplate => createEntity('Beacon', [beaconType.create()]);

function scene(name: string, ...templates: readonly EntityTemplate[]): SceneDoc {
  return { ...sceneWith(templates), id: createSceneId(), name };
}

/** Loaded at once, active and started. */
async function started(world: World, document: SceneDoc): Promise<LoadedScene> {
  const loaded = world.loadScene(document);
  await loaded.ready;
  if (world.activeScene === null) world.setActiveScene(loaded);
  world.startScene(loaded);
  return loaded;
}

/** A turn of the event loop: what has started is heard. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a scene that needs a subsystem started', () => {
  it.each<[string, () => EntityTemplate, readonly string[]]>([
    ['holding one of its components', beacon, ['mount sample.beacon']],
    ['handing a script a prefab that holds one', () => withScript(createEntity('Placer'), class extends Behaviour {}, { lamp: LAMP }), []],
  ])('is ready once it has, %s', async (_, template, mounted) => {
    const log: string[] = [];
    const slow = slowly(log);
    const holder = template();
    const world = await playing(slow.definition, beacon(), [holder]);

    const loading = world.loadScene(scene('Level', holder));
    await settled();
    expect(log).toEqual(['asked']);
    expect(loading.isReady).toBe(false);

    slow.start();
    await loading.ready;
    world.startScene(loading);
    expect(log.slice(1)).toEqual(mounted);
  });

  it('is the only one that waits: a scene that can hold none of its components asks for nothing', async () => {
    const log: string[] = [];
    const world = await playing(slowly(log).definition, beacon());
    const spark = createEntity('Spark');

    await started(world, scene('Menu', createEntity('Title')));
    world.spawn(spark);
    world.frame(STEP);

    expect(log).toEqual([]);
    expect(world.awaitsPass(spark.entity.id)).toBe(false);
  });

  it('asks once with another loading beside it, and nothing once it has started', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const world = await playing(slow.definition, beacon());

    const together = [world.loadScene(scene('A', beacon())), world.loadScene(scene('B', beacon()))];
    slow.start();
    await Promise.all(together.map(({ ready }) => ready));
    await world.loadScene(scene('C', beacon())).ready;

    expect(log).toEqual(['asked']);
  });

  it('fails with a start that does, and goes with what it holds; one that needs nothing still loads', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const world = await playing(slow.definition, beacon());
    let givenBack = 0;

    // Within a budget of nothing, one entity a frame: it fails before it is built.
    const level = world.loadScene(scene('Level', beacon(), createEntity('Prop')), {
      buildBudgetMs: 0,
      holds: [{ dispose: () => void (givenBack += 1) }],
    });
    slow.fail();

    await expect(level.ready).rejects.toThrow(REFUSED);
    await expect(world.loadScene(scene('Next', beacon())).ready).rejects.toThrow(REFUSED);
    expect(world.scenes).toEqual([]);
    expect(givenBack).toBe(1);
    expect(log).toEqual(['asked']);
    expect(world.warnings).toEqual([expect.stringContaining(REFUSED)]);
    await started(world, scene('Menu'));
  });

  it('is waited for by a switch before it leaves the scene it is in, with no loading scene', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const menu = saying(log, 'Menu');
    const game = new Game({
      ...optionsFor(slow.definition, beacon(), [menu]),
      source: { read: async () => scene('Level', beacon()) },
    });
    onTestFinished(() => game.dispose());
    await game.start('Menu', scene('Menu', menu));
    log.length = 0;

    const going = game.go('Level');
    await settled();
    game.update(STEP);
    expect(log).toEqual(['asked', 'Menu update']);

    slow.start();
    await going;
    expect(log.slice(2)).toEqual(['Menu destroy', 'mount sample.beacon']);
  });
});

describe('a component nobody announced', () => {
  it('sets its pass aside whole and holds the frames until its subsystem has started, then hears its first message', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const placer = placing();
    const other = saying(log, 'Other');
    const world = await playing(slow.definition, saying(log, 'Lamp', beaconType.create()), [placer, other]);
    await started(world, scene('Level', placer, other));
    log.length = 0;

    world.frame(STEP);
    expect(log).toEqual(['Other update', 'asked']);

    for (let frame = 0; frame < 3; frame += 1) world.frame(STEP);
    slow.start();
    await settled();
    // Neither does its start run anything itself: game code runs in a frame.
    expect(log.slice(2)).toEqual([]);

    world.frame(STEP);
    expect(log.slice(2)).toEqual(['mount sample.beacon', 'Lamp awake', 'Lamp hears hello', 'Other update', 'Lamp update']);
  });

  it('is mounted by a paused host’s pass, once it can be', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const world = await playing(slow.definition, beacon());
    world.spawn(beacon());

    world.reconcile();
    world.reconcile();
    expect(log).toEqual(['asked']);

    slow.start();
    await settled();
    world.reconcile();
    expect(log).toEqual(['asked', 'mount sample.beacon']);
  });

  it('goes without a subsystem that cannot start, which is said once, and holds no frame again', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const placer = placing();
    const world = await playing(slow.definition, saying(log, 'Lamp', beaconType.create()), [placer]);
    await started(world, scene('Level', placer));
    world.clearWarnings();
    log.length = 0;

    world.frame(STEP);
    slow.fail();
    await settled();
    world.frame(STEP);
    world.instantiate(LAMP);
    world.frame(STEP);

    expect(log).toEqual(['asked', 'Lamp awake', 'Lamp hears hello', 'Lamp update', 'Lamp update', 'Lamp awake']);
    expect(world.warnings).toEqual([expect.stringContaining(REFUSED)]);
  });

  it('keeps no scene from starting or going meanwhile, each with a pass of its own', async () => {
    const log: string[] = [];
    const slow = slowly(log);
    const [placer, hud, shop] = [placing(), saying(log, 'Hud'), saying(log, 'Shop')];
    const world = await playing(slow.definition, saying(log, 'Lamp', beaconType.create()), [placer, hud, shop]);
    await started(world, scene('Level', placer));
    const left = await started(world, scene('Hud', hud));
    const coming = world.loadScene(scene('Shop', shop));
    await coming.ready;
    log.length = 0;
    world.frame(STEP);

    world.startScene(coming);
    world.unloadScene(left);
    world.frame(STEP);
    expect(log).toEqual(['Hud update', 'asked', 'Shop awake', 'Hud destroy']);

    slow.start();
    await settled();
    world.frame(STEP);
    expect(log.slice(4)).toEqual(['mount sample.beacon', 'Lamp awake', 'Lamp hears hello', 'Shop update', 'Lamp update']);
  });

  it('is not mounted before by the pass of a scene that goes with the entity it names', async () => {
    const log: string[] = [];
    const world = await playing(slowly(log).definition, beacon());
    const target = createEntity('Target');
    // The active scene, which the spawn joins, and stays.
    await started(world, scene('Level'));
    const named = await started(world, scene('Named', target));
    world.spawn(createEntity('Relay', [{ ...relayType.create(), targetId: target.entity.id }]));
    world.frame(STEP);

    world.unloadScene(named);

    expect(log).toEqual(['asked']);
  });

  it('waits for nothing once the scene it was placed in is gone', async () => {
    const log: string[] = [];
    const [placer, hud] = [placing(), saying(log, 'Hud')];
    const world = await playing(slowly(log).definition, beacon(), [placer, hud]);
    const level = await started(world, scene('Level', placer));
    await started(world, scene('Hud', hud));
    log.length = 0;
    world.frame(STEP);

    world.unloadScene(level);
    world.frame(STEP);

    expect(log).toEqual(['Hud update', 'asked', 'Hud update']);
  });

  it.each(['start', 'fail'] as const)('leaves nothing to a start that ends after Stop: %s', async (end) => {
    const log: string[] = [];
    const slow = slowly(log);
    const world = await playing(slow.definition, beacon());
    const loading = world.loadScene(scene('Level', beacon()));
    world.spawn(beacon());
    world.frame(STEP);

    world.dispose();
    slow[end]();
    await settled();

    await expect(loading.ready).rejects.toThrow(/disposed/);
    expect(log).toEqual(['asked']);
    expect(world.warnings).toEqual([]);
  });
});
