import { assertDefined, createEntity, fixedId, type EntityTemplate } from '@three-studio/core';
import { Behaviour, Input, type Message, type ScriptClass } from '@three-studio/runtime';
import { scriptKind, scriptType, type ScriptPropValue } from '@three-studio/scripting/core';
import { ScriptBundle } from '@three-studio/scripting/runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { subsystemsOf } from '../../../packages/runtime/test/registries';
import {
  standInForTheBrowser,
  takeTheBrowserBack,
  worldRigOn,
  type WorldRigMaker,
} from '../../../packages/runtime/test/worldRig';
import { gameRegistries } from './registries';

/*
 * What makes a project's own script run on an entity: the class the bundle of
 * its world holds for it, the properties it declares at the values the entity
 * gives them, each of its hooks in its phase, and one that throws kept from the
 * rest of the game. What it can do once it runs is the façade's, whose tests are
 * the kernel's.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);
afterEach(() => {
  vi.restoreAllMocks();
});

const SCRIPT = fixedId('asset', 'the-script');

/** An entity holding the project's script, its properties at these values. */
const holder = (props: Record<string, ScriptPropValue> = {}): EntityTemplate =>
  createEntity('Holder', [{ ...scriptType.create(), assetId: SCRIPT, props }]);

/** Worlds given a bundle where the project's script is this class. */
const rigWith = (type: ScriptClass, registries = gameRegistries()): WorldRigMaker =>
  worldRigOn(registries, { bundles: new Map([[scriptKind.id, new ScriptBundle(new Map([[SCRIPT, type]]))]]) });

describe('a script', () => {
  it('has each of its hooks called in its phase, what it is sent and what it waits for before its update', async () => {
    const log: string[] = [];
    class Logs extends Behaviour {
      override onAwake() {
        log.push('awake');
      }

      override onStart() {
        log.push('start');
        this.entity.send('open');
        this.wait(0, () => log.push('waited'));
      }

      override onMessage({ name }: Message) {
        log.push(`hears ${name}`);
      }

      override onUpdate(delta: number) {
        log.push(`updates by ${delta} at ${this.time}`);
      }

      override onFixedUpdate(step: number) {
        log.push(`ticks by ${step}`);
      }

      override onLateUpdate() {
        log.push('late');
      }

      override onSceneUnload() {
        log.push('unload');
      }

      override onDestroy() {
        log.push('destroy');
      }
    }
    const { world } = await rigWith(Logs)([holder()]);
    expect(log.splice(0)).toEqual(['awake', 'start']);
    const step = world.fixedStep;

    world.frame(step);
    expect(log.splice(0)).toEqual(['hears open', 'waited', `updates by ${step} at ${step}`, `ticks by ${step}`, 'late']);

    world.unloadScene(assertDefined(world.activeScene, 'the scene'));
    expect(log).toEqual(['unload', 'destroy']);
  });

  it('has its properties at the entity’s values and all it is given before `onAwake`, and keeps it through `onDestroy`', async () => {
    const log: string[] = [];
    const registries = gameRegistries();
    registries.scriptMembers.register({
      id: fixedId('scriptMembers', 'probe'),
      members: { probe: '    readonly probe: string;' },
      types: '',
      install({ script, entity }) {
        Object.assign(script, { probe: entity.name });
        return { dispose: () => void log.push('given back') };
      },
    });
    class Reads extends Behaviour {
      static override properties = { speed: { type: 'number', default: 1 }, height: { type: 'number', default: 2 } } as const;
      speed = 1;
      height = 2;

      override onAwake() {
        const { entity, transform, world, input } = this;
        const given = world.entity(entity.id) === entity && transform === entity.transform && input instanceof Input;
        log.push(`${this.speed} ${this.height} ${String(Reflect.get(this, 'probe'))} ${given}`);
      }

      override onDestroy() {
        log.push(`leaves ${this.entity.name}`);
      }
    }
    const { world } = await rigWith(Reads, registries)([holder({ speed: 3 })]);

    world.unloadScene(assertDefined(world.activeScene, 'the scene'));

    expect(log).toEqual(['3 2 Holder true', 'leaves Holder', 'given back']);
  });

  it('takes no value for a property it does not declare, nor for one named as what it is given, which is said', async () => {
    const registries = gameRegistries();
    registries.scriptMembers.register({
      id: fixedId('scriptMembers', 'probe'),
      members: { probe: '    readonly probe: string;' },
      types: '',
      install: () => ({ dispose() {} }),
    });
    const kept: unknown[] = [];
    class Declares extends Behaviour {
      static override properties = {
        probe: { type: 'number', default: 1 },
        transform: { type: 'number', default: 1 },
        world: { type: 'number', default: 1 },
        speed: { type: 'number', default: 1 },
      } as const;

      override onAwake() {
        const [speed, probe, gone] = ['speed', 'probe', 'gone'].map((name) => Reflect.get(this, name));
        kept.push(speed, probe, gone, typeof this.transform.position, typeof this.world.spawn);
      }
    }

    const { world } = await rigWith(Declares, registries)([holder({ probe: 5, transform: 2, world: 2, speed: 3, gone: 4 })]);

    expect(kept).toEqual([3, undefined, undefined, 'object', 'function']);
    expect(world.warnings.filter((line) => line.includes('Holder'))).toEqual(
      ['probe', 'transform', 'world'].map((name) => `"Holder": script property "${name}" is a reserved name and was ignored.`),
    );
  });

  it('is disabled by a hook that throws, which is said once, and still cleans up', async () => {
    const calls: string[] = [];
    class Faulty extends Behaviour {
      override onUpdate() {
        calls.push('update');
        throw new Error('Broken.');
      }

      override onLateUpdate() {
        calls.push('late');
      }

      override onDestroy() {
        calls.push('destroy');
      }
    }
    const rig = await rigWith(Faulty)([holder()]);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    rig.run(0.1);
    rig.world.dispose();

    expect(calls).toEqual(['update', 'destroy']);
    expect(rig.world.warnings.filter((line) => line.includes('failed in'))).toEqual(['Holder/Faulty failed in onUpdate: Broken.']);
  });
});

/*
 * The classes of a bundle go to the world given it, and to no other: a table of
 * the page's, filled by whichever bundle was loaded last, was every world's at
 * once.
 */
describe('the class a script runs', () => {
  /** Which class woke, in order. */
  const woke: string[] = [];
  const saying = (name: string): ScriptClass =>
    class extends Behaviour {
      override onAwake() {
        woke.push(name);
      }
    };

  afterEach(() => {
    woke.length = 0;
  });

  it('is the one the bundle of its own world holds', async () => {
    await rigWith(saying('first'))([holder()]);
    await rigWith(saying('second'))([holder()]);

    expect(woke).toEqual(['first', 'second']);
  });

  it('is none where that bundle holds none, whatever another world was given, and that is said', async () => {
    await rigWith(saying('first'))([holder()]);
    const { world } = await worldRigOn(gameRegistries())([holder()]);

    expect(woke).toEqual(['first']);
    expect(world.warnings).toContain('"Holder" references a script that is not compiled.');
  });

  it('is not run in a world with no scripts subsystem, which is said', async () => {
    const registries = gameRegistries();
    const scripts = fixedId('subsystem', 'scripts');
    const subsystems = subsystemsOf(registries.subsystems.values().filter(({ id }) => id !== scripts));

    const { world } = await rigWith(saying('first'), { ...registries, subsystems })([holder()]);

    expect(woke).toEqual([]);
    expect(world.warnings).toContain('"Holder" has a script, and this world runs none: it has no scripts subsystem.');
  });
});
