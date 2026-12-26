import {
  assertDefined,
  combineDisposables,
  fixedId,
  type AssetId,
  type ComponentId,
  type Disposable,
  type EntityId,
} from '@three-studio/core';
import {
  EntityChannel,
  inputOf,
  worldScriptsOf,
  type Behaviour,
  type BehaviourDefinition,
  type ComponentBehaviour,
  type Entity,
  type RuntimeRegistries,
  type ScriptClass,
  type ScriptSite,
  type SubsystemDefinition,
  type World,
} from '@three-studio/runtime';
import { beaconType, programKind, relayType, runnerType, type RelayComponent } from './core';

/*
 * The samples where a world runs, a test reading each of the world.
 *
 * A beacon is lit once its behaviour starts, and out once it is taken down. A
 * relay is simulated: from where its entity is drawn when it is mounted it
 * comes down by its gain, in metres a second, a tick at a time, drawn there once
 * a frame, and calls the entity it targets at each tick. A beacon listens for
 * the calls to its own entity. A runner runs the class its program is, on what
 * the runtime gives every script.
 */

const lit = new WeakMap<World, Set<EntityId>>();

/** The entities whose beacon is lit in this world. */
export function litIn(world: World): readonly EntityId[] {
  return [...(lit.get(world) ?? [])];
}

/** A relay as its world holds it, and how high it is. */
interface Held {
  readonly entityId: EntityId;
  relay: RelayComponent;
  height: number;
}

/** What the relays provide a world: each of them, and the channel they call on. */
interface Relays {
  readonly held: ReadonlyMap<ComponentId, Held>;
  readonly calls: EntityChannel<number>;
}

const relays = new WeakMap<World, Relays>();

/** The entity's relay as the world's subsystem holds it, tuned values included; `null` when it holds none. */
export function relayIn(world: World, entityId: EntityId): Readonly<Held> | null {
  for (const held of relays.get(world)?.held.values() ?? []) if (held.entityId === entityId) return held;
  return null;
}

/** How high it is after the last tick. */
export function heightOf(world: World, entityId: EntityId): number | null {
  return relayIn(world, entityId)?.height ?? null;
}

/** Where a world's relays call: listened on by entity, told the height it is called from. */
export function callsOf(world: World): EntityChannel<number> | null {
  return relays.get(world)?.calls ?? null;
}

/** Made before the scripts and the behaviours, ticked after them and drawn before them, as what simulates a scene is. */
export const relaySubsystem: SubsystemDefinition = {
  id: fixedId('subsystem', 'sample.relay'),
  order: 28,
  phases: { fixed: 100, lateUpdate: -100 },
  mounts: [relayType.id],
  create(world) {
    const held = new Map<ComponentId, Held>();
    const calls = new EntityChannel<number>();
    relays.set(world, { held, calls });
    const drawn = (entityId: EntityId) => assertDefined(world.binder.getObject(entityId), 'the relay drawn');
    return {
      mount(entityId, component) {
        if (component.type !== relayType.id) return;
        held.set(component.id, { entityId, relay: component, height: drawn(entityId).position.y });
      },
      patch(_, previous, next) {
        const relay = held.get(previous.id);
        if (relay && next.type === relayType.id) relay.relay = next;
      },
      unmount: (_, component) => void held.delete(component.id),
      fixed(step) {
        for (const each of held.values()) {
          each.height -= each.relay.tuning.gain * step;
          if (each.relay.targetId !== null) calls.publish(each.relay.targetId, each.height);
        }
      },
      lateUpdate() {
        for (const { entityId, height } of held.values()) drawn(entityId).position.y = height;
      },
      dispose: () => void relays.delete(world),
    };
  },
};

/** What the programs' one file gives a world: the class each program is, by its id. A test makes it of its own classes. */
export class ProgramBundle {
  constructor(readonly classes: ReadonlyMap<AssetId, ScriptClass>) {}
}

/** A class at work on an entity: each of its hooks called in its phase, until one throws, which is said once. */
class RunningProgram implements ComponentBehaviour, ScriptSite {
  /** What it holds of its world, given back once it is destroyed. */
  readonly held: Disposable[] = [];
  private failed = false;

  constructor(
    readonly script: Behaviour,
    readonly entity: Entity,
    readonly world: World,
  ) {}

  run<A>(hook: string, call: ((this: Behaviour, arg: A) => void) | undefined, arg: A): void {
    if (this.failed) return;
    try {
      call?.call(this.script, arg);
    } catch (cause) {
      this.failed = true;
      console.error(cause);
      const name = `${this.entity.name}/${this.script.constructor.name}`;
      this.world.warn(`${name} failed in ${hook}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  start(): void {
    this.run('onStart', this.script.onStart, undefined);
  }

  update(delta: number): void {
    this.script.time += delta;
    this.script.advanceTimers(delta, this);
    this.run('onUpdate', this.script.onUpdate, delta);
  }

  fixedUpdate(step: number): void {
    this.run('onFixedUpdate', this.script.onFixedUpdate, step);
  }

  postUpdate(): void {
    this.run('onLateUpdate', this.script.onLateUpdate, undefined);
  }

  onSceneUnload(): void {
    this.run('onSceneUnload', this.script.onSceneUnload, undefined);
  }

  dispose(): void {
    this.run('onDestroy', this.script.onDestroy, undefined);
    for (const held of this.held) held.dispose();
  }
}

/** A module running classes of its own on the scripts' façade, in as few words as that takes. */
const runnerBehaviour: BehaviourDefinition = {
  id: runnerType.id,
  // As the scripts: after what they reach, the player and its camera among it.
  order: 40,
  create({ entity: record, object, component }, world) {
    if (component.type !== runnerType.id || component.programId === null) return null;
    const bundle = world.bundles.get(programKind.id);
    // Refused where a module says it and goes on: a test that hands its world
    // no class would pass by running none.
    const Program = assertDefined(
      bundle instanceof ProgramBundle ? bundle.classes.get(component.programId) : undefined,
      `the class "${record.name}" runs, in the world's bundles`,
    );
    const scripts = assertDefined(worldScriptsOf(world), 'what the scripts of the world share');

    const entity = scripts.handle(record, object);
    const script: Behaviour = Object.assign(new Program(), component.values, {
      entity,
      transform: entity.transform,
      world: scripts,
      input: inputOf(world),
      scenes: world.sceneOf(record.id)?.scenes ?? null,
    });
    const running = new RunningProgram(script, entity, world);
    for (const contribution of scripts.contributions) running.held.push(contribution.install(running));
    const { onMessage } = script;
    if (onMessage) {
      running.held.push(scripts.messages.listen(entity.id, (message) => running.run('onMessage', onMessage, message)));
    }
    running.run('onAwake', script.onAwake, undefined);
    return running;
  },
};

/** What runs the program alone: see `activateProgram` in `core.ts`, called first. */
export function activateProgram(registries: RuntimeRegistries): Disposable {
  return registries.behaviours.register(runnerBehaviour);
}

export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.subsystems.register(relaySubsystem),
    registries.behaviours.register({
      id: beaconType.id,
      order: 900,
      create({ entity }, world) {
        const beacons = lit.get(world) ?? new Set<EntityId>();
        lit.set(world, beacons);
        const listening = callsOf(world)?.listen(entity.id, () => {});
        return {
          start: () => void beacons.add(entity.id),
          dispose() {
            listening?.dispose();
            beacons.delete(entity.id);
          },
        };
      },
    }),
    activateProgram(registries),
  ]);
}
