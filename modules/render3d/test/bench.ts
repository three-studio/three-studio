import { createMeshEntity, type GeometryKind } from '@three-studio/render3d/core';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';

const SHAPES: readonly GeometryKind[] = ['box', 'sphere', 'cylinder', 'torus', 'capsule', 'torusKnot'];

/** Still meshes under a shadowed sun, of a few shapes, as a level is mostly made of. */
export const bench: ModuleBench = {
  unit: (index) => onGrid(createMeshEntity(SHAPES[index % SHAPES.length] ?? 'box'), index, 1.5, 0.5),
  count: { node: 300, app: 3000 },
  settleFrames: 1,
  bytesPerFrame: 64,
};
