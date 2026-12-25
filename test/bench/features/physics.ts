import {
  colliderType,
  createColliderShape,
  createEntity,
  createMeshEntity,
  rigidbodyType,
  type EntityTemplate,
} from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import { physicsStats } from '../../../packages/runtime/src/physics/physicsOf';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';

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
export const physics: Feature = {
  id: 'physics',
  registers: ['physics', 'rigidbody', 'collider', 'joint', 'physicsMaterial'],
  sources: [
    'node_modules/@dimforge/rapier3d-compat',
    'packages/core/src/components/collider',
    'packages/core/src/components/joint',
    'packages/core/src/components/rigidbody',
    'packages/core/src/project/layers.ts',
    'packages/core/src/scene/bodies.ts',
    'packages/core/src/scene/physicsMaterial.ts',
    'packages/editor/src/components/collider',
    'packages/editor/src/components/joint',
    'packages/editor/src/components/rigidbody',
    'packages/editor/src/settings/drawers/LayersDrawer.tsx',
    'packages/editor/src/viewport/PhysicsDebug.ts',
    'packages/runtime/src/physics',
  ],
  needs: [],
  bench: {
    unit: (index) => onGrid(createEntity('Crate', [rigidbodyType.create(), colliderType.create()]), index, 1.5, 2),
    count: { node: 1000, app: 1000 },
    settleFrames: 300,
    bytesPerFrame: 1024,
    around: () => [floor()],
    held: rapierHolds,
    faults: {
      atRest: 'Rapier is stepped with no body in the scene, and reads the host’s clock at each step: F38.',
      removal: 'Rapier takes a body out in a time that grows with those it holds: F38.',
    },
  },
};
