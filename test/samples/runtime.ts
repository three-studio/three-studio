import { assertDefined, combineDisposables, fixedId, type ComponentId, type Disposable, type EntityId } from '@three-studio/core';
import { EntityChannel, type RuntimeRegistries, type SubsystemDefinition, type World } from '@three-studio/runtime';
import { beaconType, relayType, type RelayComponent } from './core';

/*
 * The samples where a world runs, a test reading each of the world.
 *
 * A beacon is lit once its behaviour starts, and out once it is taken down. A
 * relay is simulated: from where its entity is drawn when it is mounted it
 * comes down by its gain, in metres a second, a tick at a time, drawn there once
 * a frame, and calls the entity it targets at each tick. A beacon listens for
 * the calls to its own entity.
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
  ]);
}
