import { createEntity, type EntityTemplate } from '@three-studio/core';
import { colliderType, createColliderShape, rigidBodyType } from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import type { World } from '@three-studio/runtime';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';
import { physicsStats } from '../src/runtime/physicsOf';

/** A slab under the whole grid, its top at the origin's height. */
export function floor(): EntityTemplate {
  const slab = createMeshEntity('box');
  slab.components.push({ ...colliderType.create(), shape: { ...createColliderShape('box'), size: [1, 1, 1] } });
  slab.entity.transform.position = [0, -0.5, 0];
  slab.entity.transform.scale = [200, 1, 200];
  return slab;
}

/** What Rapier holds for a world. */
export function rapierHolds(world: World): number {
  const stats = physicsStats(world);
  return stats === null ? 0 : stats.rapierBodies + stats.rapierColliders + stats.rapierControllers;
}

/** Boxes dropped onto a floor, read once they sleep, as a level's props are most of the time. */
export const bench: ModuleBench = {
  unit: (index) => onGrid(createEntity('Crate', [rigidBodyType.create(), colliderType.create()]), index, 1.5, 2),
  count: { node: 1000, app: 1000 },
  settleFrames: 300,
  bytesPerFrame: 1024,
  around: () => [floor()],
  held: rapierHolds,
};
