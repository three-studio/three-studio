import { createEntity } from '@three-studio/core';
import { particleEmitterType } from '@three-studio/particles/core';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';

/** Emitters at their defaults: a draw call and a shader each, and nothing of a frame's own in JS. */
export const bench: ModuleBench = {
  unit: (index) => onGrid(createEntity('Embers', [particleEmitterType.create()]), index, 1.5),
  count: { node: 1000, app: 100 },
  settleFrames: 1,
  bytesPerFrame: 64,
};
