import {
  createCameraEntity,
  createEntity,
  createLightEntity,
  createWaterEntity,
  fixedId,
  noOverrides,
  renderingBatching,
  simulationMaxSubsteps,
  skySunDirection,
  type Disposable,
  type EntityId,
  type SubsystemId,
  type Vec3,
} from '@three-studio/core';
import { OrthographicCamera, PerspectiveCamera, Scene } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { relayAt } from '../../../test/samples/core';
import { heightOf } from '../../../test/samples/runtime';
import { sceneWith, settingsWith } from '../../core/test/fixtures';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { AssetCache } from '../src/assets/AssetCache';
import { Input } from '../src/input/Input';
import { inputOf } from '../src/input/inputOf';
import { bindScene } from '../src/SceneBinder';
import { Behaviour } from '../src/scripting/ScriptHost';
import { WaterSurface } from '../src/systems/WaterSurface';
import { CAMERA_PRIORITY, CameraClaims } from '../src/world/cameras';
import { StudioTime } from '../src/time/StudioTime';
import { EntityChannel } from '../src/world/channel';
import { SunService } from '../src/world/sun';
import { World, type Phase, type Subsystem, type SubsystemDefinition } from '../src/world/World';
import { builtInRegistries, sampledRegistries, subsystemsOf } from './registries';
import {
  bundleOf,
  standInCanvas,
  standInForTheBrowser,
  takeTheBrowserBack,
  withScript,
  worldRig,
  worldRigOn,
} from './worldRig';

/*
 * A world in Play runs its registered subsystems: each built once, by the rank
 * it declares, its hooks run in the world's fixed phases by their order keys,
 * what it finds wrong said among the world's warnings, and each taken down last
 * first.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** A subsystem that writes what it is asked to do into `log`, under its id; ranked after the kernel's unless told. */
function logging(
  id: SubsystemId,
  log: string[],
  hooks: readonly (Phase | 'start' | 'settle' | 'diagnose')[],
  { order = 100, phases }: Partial<Pick<SubsystemDefinition, 'order' | 'phases'>> = {},
): SubsystemDefinition {
  const name: string = id;
  return {
    id,
    order,
    ...(phases === undefined ? {} : { phases }),
    create() {
      log.push(`${name} created`);
      const subsystem: Subsystem = { dispose: () => void log.push(`${name} disposed`) };
      for (const hook of hooks) {
        if (hook === 'diagnose') subsystem.diagnose = () => [`${name} finds the scene wanting.`];
        else if (hook === 'start' || hook === 'settle') subsystem[hook] = () => void log.push(`${name} ${hook}`);
        else subsystem[hook] = (value: number) => void log.push(`${name}.${hook}(${value})`);
      }
      return subsystem;
    },
  };
}

/** Kernel registries with these subsystems registered after the kernel's own. */
function registriesWith(...definitions: readonly SubsystemDefinition[]) {
  const registries = builtInRegistries();
  for (const definition of definitions) registries.subsystems.register(definition);
  return registries;
}

describe('a world in Play', () => {
  it('builds each subsystem after those of a lower rank, which it may read', async () => {
    const log: string[] = [];
    const tallies = new WeakMap<object, number>();
    const counting: SubsystemDefinition = {
      id: fixedId('subsystem', 'counting'),
      order: 100,
      create(world) {
        tallies.set(world, 3);
        return { dispose() {} };
      },
    };
    const reading: SubsystemDefinition = {
      id: fixedId('subsystem', 'reading'),
      order: 110,
      // Awaited before the next one is built: a subsystem may need a module's
      // loading, as one built on a WebAssembly library does.
      async create(world) {
        await Promise.resolve();
        log.push(`read ${tallies.get(world)}`);
        return { dispose() {} };
      },
    };

    await worldRigOn(registriesWith(logging(fixedId('subsystem', 'last'), log, [], { order: 120 }), reading, counting))([]);

    expect(log).toEqual(['read 3', 'last created']);
  });

  it('is the same world whatever order its subsystems registered in', async () => {
    // A module registers after the kernel, and before another by its name: the
    // behaviours, made before what simulates them, would find nothing to command.
    const lived = async (inOrder: (all: readonly SubsystemDefinition[]) => readonly SubsystemDefinition[]) => {
      const log: string[] = [];
      const said = ['update', 'fixed', 'lateUpdate', 'start', 'settle', 'diagnose'] as const;
      const registries = sampledRegistries();
      registries.behaviours.register({
        id: 'sample.relay',
        order: 90,
        create({ entity }, world) {
          log.push(`relay ${heightOf(world, entity.id) === null ? 'missing' : 'there'}`);
          return {};
        },
      });
      const subsystems = subsystemsOf(
        inOrder([
          ...registries.subsystems.values(),
          logging(fixedId('subsystem', 'first'), log, said, { order: 5 }),
          logging(fixedId('subsystem', 'between'), log, said, { order: 35, phases: { fixed: 1 } }),
          logging(fixedId('subsystem', 'last'), log, said),
        ]),
      );
      const rig = await worldRigOn({ ...registries, subsystems })([relayAt([0, 5, 0])]);
      rig.world.frame(rig.world.fixedStep);
      const { warnings } = rig.world;
      rig.world.dispose();
      return { ids: subsystems.values().map(({ id }) => id), log, warnings: [...warnings] };
    };

    const forward = await lived((all) => all);
    const backward = await lived((all) => all.toReversed());

    expect(backward).toEqual(forward);
    expect(forward.log).toContain('relay there');
    expect(forward.ids).toEqual([
      'first', 'input', 'sample.relay', 'between', 'scripts', 'behaviours', 'batching', 'last',
    ]);
  });

  it('runs each phase by its keys, a tie by rank', async () => {
    const log: string[] = [];
    const rig = await worldRigOn(
      registriesWith(
        logging(fixedId('subsystem', 'c'), log, ['update', 'lateUpdate'], { order: 120 }),
        logging(fixedId('subsystem', 'b'), log, ['update', 'renderPrep', 'lateUpdate'], {
          order: 110,
          phases: { update: -5 },
        }),
        logging(fixedId('subsystem', 'a'), log, ['update', 'lateUpdate', 'renderPrep'], {
          phases: { update: 10, lateUpdate: -1 },
        }),
      ),
    )([]);
    log.length = 0;

    rig.world.frame(0.5);

    expect(log).toEqual([
      'b.update(0.5)',
      'c.update(0.5)',
      'a.update(0.5)',
      'a.lateUpdate(0.5)',
      'b.lateUpdate(0.5)',
      'c.lateUpdate(0.5)',
      'a.renderPrep(0.5)',
      'b.renderPrep(0.5)',
    ]);
  });

  it('runs the fixed phase once per whole step, and not at all in a frame that holds none', async () => {
    const log: string[] = [];
    const rig = await worldRigOn(registriesWith(logging(fixedId('subsystem', 'ticker'), log, ['fixed'])))([]);
    log.length = 0;
    const step = rig.world.fixedStep;

    rig.world.frame(0);
    expect(log).toEqual([]);

    rig.world.frame(step);
    expect(log).toEqual([`ticker.fixed(${step})`]);
  });

  it('says what each subsystem finds wrong, among the world’s warnings', async () => {
    const rig = await worldRigOn(registriesWith(logging(fixedId('subsystem', 'fussy'), [], ['diagnose'])))([]);

    expect(rig.world.warnings).toContain('fussy finds the scene wanting.');
  });

  it('takes its subsystems down last first', async () => {
    const log: string[] = [];
    const rig = await worldRigOn(
      registriesWith(
        logging(fixedId('subsystem', 'a'), log, []),
        logging(fixedId('subsystem', 'b'), log, []),
        logging(fixedId('subsystem', 'c'), log, []),
      ),
    )([]);
    log.length = 0;

    rig.world.dispose();

    expect(log).toEqual(['c disposed', 'b disposed', 'a disposed']);
  });

  it('refuses a second subsystem under an id already taken', () => {
    const registries = builtInRegistries();
    const input: SubsystemId = fixedId('subsystem', 'input');

    expect(() => registries.subsystems.register({ id: input, order: 10, create: () => ({ dispose() {} }) })).toThrow(
      /already registered/,
    );
  });

  it('takes down what it built when a subsystem cannot be built, and rejects', async () => {
    const log: string[] = [];
    const broken: SubsystemDefinition = {
      id: fixedId('subsystem', 'broken'),
      order: 100,
      create() {
        throw new Error('No device for this one.');
      },
    };

    await expect(
      worldRigOn(
        registriesWith(logging(fixedId('subsystem', 'a'), log, []), broken, logging(fixedId('subsystem', 'c'), log, [])),
      )([]),
    ).rejects.toThrow('No device for this one.');
    expect(log).toEqual(['a created', 'a disposed']);
  });
});

describe('input, a subsystem', () => {
  it('is the world’s `Input`, hearing the element it was handed, and goes with the world', async () => {
    const rig = await worldRig([]);
    const input = inputOf(rig.world);

    expect(input).toBeInstanceOf(Input);
    rig.press('KeyW');
    expect(input?.isDown('KeyW')).toBe(true);
    rig.release('KeyW');

    rig.world.dispose();
    rig.press('KeyW');
    expect(inputOf(rig.world)).toBeNull();
    expect(input?.isDown('KeyW')).toBe(false);
  });

  it('is absent from a world handed no element', async () => {
    const registries = builtInRegistries();
    const world = await World.play({
      time: new StudioTime(),
      document: sceneWith([]),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());

    expect(inputOf(world)).toBeNull();
  });

  it('hears nothing until its world’s first scene starts: the mouse moved over a building scene does not turn it', async () => {
    // A world is made, and its first scene built, while the page may still be
    // moving the mouse over a locked pointer: a level left, a loading screen.
    const { canvas, element } = standInCanvas();
    Object.assign(document, { pointerLockElement: canvas, exitPointerLock: () => {} });
    onTestFinished(() => {
      Reflect.deleteProperty(document, 'pointerLockElement');
      Reflect.deleteProperty(document, 'exitPointerLock');
    });
    const registries = builtInRegistries();
    const world = await World.play({
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
      element,
      input: { keys: 'element' },
    });
    onTestFinished(() => world.dispose());
    const scene = world.loadScene(sceneWith([]), { buildBudgetMs: 0 });

    canvas.dispatchEvent(mouseMoved(300, -120));
    await scene.ready;
    expect(inputOf(world)).toBeNull();
    world.startScene(scene);

    const input = inputOf(world);
    expect(input).toBeInstanceOf(Input);
    expect(input?.consumeMouseDelta({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    canvas.dispatchEvent(mouseMoved(4, 2));
    expect(input?.consumeMouseDelta({ x: 0, y: 0 })).toEqual({ x: 4, y: 2 });
  });
});

/** The mouse moved under a pointer lock, as `Input` reads it. */
function mouseMoved(movementX: number, movementY: number): Event {
  return Object.assign(new Event('pointermove'), { movementX, movementY, pointerType: 'mouse' });
}

describe('the fixed step', () => {
  it('runs one tick per whole step, keeps the rest, and says how far into the next it is', async () => {
    const log: string[] = [];
    const rig = await worldRigOn(registriesWith(logging(fixedId('subsystem', 'ticker'), log, ['fixed'])))([]);
    log.length = 0;
    const step = rig.world.fixedStep;

    rig.world.frame(step * 2.5);
    expect(log).toHaveLength(2);
    expect(rig.world.fixedAlpha).toBeCloseTo(0.5, 6);

    rig.world.frame(step);
    expect(log).toHaveLength(3);
    expect(rig.world.fixedAlpha).toBeCloseTo(0.5, 6);
  });

  it('runs no more ticks in a frame than the project’s substeps, and drops the rest', async () => {
    const log: string[] = [];
    const rig = await worldRigOn(registriesWith(logging(fixedId('subsystem', 'ticker'), log, ['fixed'])))([], settingsWith([simulationMaxSubsteps, 3]));
    log.length = 0;

    rig.world.frame(rig.world.fixedStep * 10);

    expect(log).toHaveLength(3);
    expect(rig.world.fixedAlpha).toBeLessThan(1);
  });

  it('runs the behaviours’ fixed hooks where nothing else runs in the phase', async () => {
    const ticks: number[] = [];
    class Ticking extends Behaviour {
      override onFixedUpdate(step: number) {
        ticks.push(step);
      }
    }
    const ticker = withScript(createEntity('Ticker'), Ticking);
    const registries = builtInRegistries();
    const world = await World.play({
      time: new StudioTime(),
      document: sceneWith([ticker]),
      registries,
      scripts: bundleOf([ticker]),
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());

    world.frame(world.fixedStep);

    expect(ticks).toEqual([world.fixedStep]);
  });
});

describe('an entity channel', () => {
  const door = fixedId('entity', 'door');
  const lamp = fixedId('entity', 'lamp');

  it('tells an entity’s listeners in the order they began, and no other entity’s', () => {
    const channel = new EntityChannel<string>();
    const heard: string[] = [];
    channel.listen(door, (event) => heard.push(`first ${event}`));
    channel.listen(lamp, (event) => heard.push(`lamp ${event}`));
    channel.listen(door, (event) => heard.push(`second ${event}`));

    channel.publish(door, 'opens');

    expect(heard).toEqual(['first opens', 'second opens']);
    expect(channel.listenedEntities()).toEqual([door, lamp]);
  });

  it('stops telling a listener once it is disposed, and forgets an entity nobody listens on', () => {
    const channel = new EntityChannel<string>();
    const heard: string[] = [];
    const listening = channel.listen(door, (event) => heard.push(event));

    channel.publish(door, 'once');
    listening.dispose();
    listening.dispose();
    channel.publish(door, 'twice');

    expect(heard).toEqual(['once']);
    expect(channel.listenedEntities()).toEqual([]);
  });

  it('finishes the publish in hand when a listener stops another', () => {
    const channel = new EntityChannel<string>();
    const heard: string[] = [];
    let later: Disposable | null = null;
    channel.listen(door, () => {
      heard.push('first');
      later?.dispose();
    });
    later = channel.listen(door, () => heard.push('later'));

    channel.publish(door, 'one');
    channel.publish(door, 'two');

    expect(heard).toEqual(['first', 'later', 'first']);
  });
});

describe('camera claims', () => {
  it('give the view to the highest priority, the first to claim among equals, else a default view', () => {
    const claims = new CameraClaims();
    const authored = new PerspectiveCamera();
    const firstMain = new PerspectiveCamera();
    const secondMain = new PerspectiveCamera();
    const driven = new PerspectiveCamera();
    const fallback = claims.active;
    expect(fallback.position.toArray()).toEqual([8, 6, 12]);

    const byAuthored = claims.claim(authored, CAMERA_PRIORITY.authored);
    const byFirstMain = claims.claim(firstMain, CAMERA_PRIORITY.main);
    const bySecondMain = claims.claim(secondMain, CAMERA_PRIORITY.main);
    const byDriven = claims.claim(driven, CAMERA_PRIORITY.driven);
    expect(claims.active).toBe(driven);

    byDriven.dispose();
    expect(claims.active).toBe(firstMain);
    byFirstMain.dispose();
    byFirstMain.dispose();
    expect(claims.active).toBe(secondMain);
    bySecondMain.dispose();
    expect(claims.active).toBe(authored);
    byAuthored.dispose();
    expect(claims.active).toBe(fallback);
  });

  it('are walked when the view is asked for, once for all that came or went since', () => {
    const claims = new CameraClaims();
    let walked = 0;
    // Whether a scene above hides it is asked of each claim as they are walked.
    const cameras = Array.from({ length: 10 }, () =>
      Object.defineProperty(new PerspectiveCamera(), 'parent', {
        get: () => {
          walked += 1;
          return null;
        },
      }),
    );

    const held = cameras.map((camera) => claims.claim(camera, CAMERA_PRIORITY.driven));
    expect(claims.active).toBe(cameras[0]);
    expect(claims.active).toBe(cameras[0]);
    expect(walked).toBe(10);

    for (const claim of held.slice(0, 6)) claim.dispose();
    expect(claims.active).toBe(cameras[6]);
    expect(walked).toBe(14);
  });

  it('fit a perspective camera by its aspect and an orthographic one by its width, then each that claims later', () => {
    const claims = new CameraClaims();
    const perspective = new PerspectiveCamera(60, 1);
    claims.claim(perspective, CAMERA_PRIORITY.main);

    claims.setAspect(2);
    const orthographic = new OrthographicCamera(-5, 5, 5, -5);
    claims.claim(orthographic, CAMERA_PRIORITY.authored);

    expect(perspective.aspect).toBe(2);
    expect([orthographic.left, orthographic.right, orthographic.top, orthographic.bottom]).toEqual([-10, 10, 5, -5]);
  });

  it('say there is no camera only when nothing claims the view', () => {
    const claims = new CameraClaims();
    expect(claims.diagnose()).toEqual(['No camera; using a default view.']);

    claims.claim(new PerspectiveCamera(), CAMERA_PRIORITY.authored);
    expect(claims.diagnose()).toEqual([]);
  });

  it('are made in Play by the scene’s cameras, its main one drawn through and two of them said', async () => {
    const first = createCameraEntity();
    const second = createCameraEntity();
    const plain = createCameraEntity();
    for (const camera of [first, second]) {
      const component = camera.components[0];
      if (component?.type !== 'camera') throw new Error('A camera entity holds a camera.');
      component.isMain = true;
    }
    const rig = await worldRig([plain, first, second, createLightEntity('directional')]);

    expect(rig.world.cameras.active).toBe(rig.world.binder.getObject(first.entity.id)?.children[0]);
    expect(rig.world.warnings).toContain('2 cameras are marked main; the first one is used.');
    expect(rig.world.warnings.filter((line) => line.includes('No camera'))).toEqual([]);
  });

  it('say a scene with no light renders black, from the light system, and nothing of one lit', async () => {
    const dark = await worldRig([createCameraEntity()]);
    const lit = await worldRig([createCameraEntity(), createLightEntity('point')]);

    expect(dark.world.warnings).toContain(
      'This scene has no lights, so it renders black. While you edit, the Viewport lights it with a default light that Play and a build do not have.',
    );
    expect(lit.world.warnings.filter((line) => line.includes('no lights'))).toEqual([]);
  });
});

describe('the sun', () => {
  it('is what the sky and each light provide, until they stop', () => {
    const sun = new SunService();
    const lamp = fixedId('entity', 'lamp');
    expect(sun.of(null)).toBeNull();

    const sky = sun.provide(null, { sun: () => ({ direction: [0, 1, 0], color: '#ffffff' }) });
    const light = sun.provide(lamp, { sun: () => ({ direction: [1, 0, 0], color: '#ff0000' }) });
    expect(sun.of(null)?.direction).toEqual([0, 1, 0]);
    expect(sun.of(lamp)?.color).toBe('#ff0000');

    light.dispose();
    light.dispose();
    sky.dispose();
    expect(sun.of(lamp)).toBeNull();
    expect(sun.of(null)).toBeNull();
  });

  it('follows a light that turns and changes colour, and lights the water linked to it or to the sky', () => {
    const registries = builtInRegistries();
    const sun = new SunService();
    const lamp = createLightEntity('directional');
    lamp.entity.transform.rotation = [0, Math.PI / 2, 0];
    const lit = createWaterEntity();
    const skyLit = createWaterEntity();
    for (const component of [...lamp.components, ...lit.components]) {
      if (component.type === 'light') component.color = '#ff8800';
      if (component.type === 'water') component.sun = { kind: 'light', entity: lamp.entity.id };
    }
    const document = sceneWith([lamp, lit, skyLit]);
    const binder = bindScene(new Scene(), document, {
      time: new StudioTime(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: settingsWith([renderingBatching, false]),
      cameras: new CameraClaims(),
      sun,
    });
    onTestFinished(() => binder.dispose());
    const surfaceOf = (entityId: EntityId) => {
      const surface = binder.getObject(entityId)?.children.find((child) => child instanceof WaterSurface);
      if (!(surface instanceof WaterSurface)) throw new Error('The water drew no surface.');
      return surface;
    };

    const turned = sun.of(lamp.entity.id);
    expect(turned?.direction.map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual([1, 0, 0]);
    expect(turned?.color).toBe('#ff8800');
    expect(surfaceOf(lit.entity.id).sunDirection.value.x).toBeCloseTo(1);
    expect(surfaceOf(lit.entity.id).sunColor.value.getHexString()).toBe('ff8800');
    // Mounted before the environment was synced, and still lit by the sky.
    const [x, y, z] = skySunDirection(document.environment.sky);
    expect(surfaceOf(skyLit.entity.id).sunDirection.value.toArray().map((value) => +value.toFixed(6))).toEqual(
      [x, y, z].map((value) => +value.toFixed(6)),
    );

    // New objects, as an edit makes them: the binder patches what changed by reference.
    const rotation: Vec3 = [0, -Math.PI / 2, 0];
    const turnedBack = {
      entity: { ...lamp.entity, transform: { ...lamp.entity.transform, rotation } },
      components: lamp.components.map((component) =>
        component.type === 'light' ? { ...component, color: '#00ff00' } : component,
      ),
    };
    binder.sync(sceneWith([turnedBack, lit, skyLit]));
    const moved = sun.of(lamp.entity.id);
    expect(moved?.direction.map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual([-1, 0, 0]);
    expect(moved?.color).toBe('#00ff00');

    binder.sync(sceneWith([lit, skyLit]));
    expect(sun.of(lamp.entity.id)).toBeNull();
  });
});

describe('the window’s clock', () => {
  it('is handed to every world of the window, which read one elapsed time', async () => {
    const registries = builtInRegistries();
    const time = new StudioTime();
    const worlds = await Promise.all(
      [0, 1].map(() =>
        World.play({
          document: sceneWith([]),
          registries,
          assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
          settings: noOverrides(),
          time,
        }),
      ),
    );
    onTestFinished(() => worlds.forEach((world) => world.dispose()));

    time.advance(0.25);

    expect(worlds.map((world) => world.time)).toEqual([time, time]);
    expect(worlds.map((world) => world.time.elapsed)).toEqual([0.25, 0.25]);
  });
});
