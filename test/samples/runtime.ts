import type { Disposable, EntityId } from '@three-studio/core';
import type { RuntimeRegistries, World } from '@three-studio/runtime';
import { beaconType } from './core';

/*
 * The samples where a world runs: a beacon is lit once its behaviour starts, and
 * out once it is taken down, which a test reads of the world.
 */

const lit = new WeakMap<World, Set<EntityId>>();

/** The entities whose beacon is lit in this world. */
export function litIn(world: World): readonly EntityId[] {
  return [...(lit.get(world) ?? [])];
}

export function activate(registries: RuntimeRegistries): Disposable {
  return registries.behaviours.register({
    id: beaconType.id,
    order: 900,
    create({ entity }, world) {
      const beacons = lit.get(world) ?? new Set<EntityId>();
      lit.set(world, beacons);
      return { start: () => void beacons.add(entity.id), dispose: () => void beacons.delete(entity.id) };
    },
  });
}
