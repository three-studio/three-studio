import { createWaterEntity } from '@three-studio/core';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';

/** One surface in the app: it draws the scene a second time, reflected. */
export const water: Feature = {
  id: 'water',
  registers: ['water'],
  sources: [
    'packages/core/src/components/water',
    'packages/core/src/scene/water.ts',
    'packages/editor/src/components/water',
    'packages/runtime/src/components/water',
    'packages/runtime/src/systems/WaterSurface.ts',
    'packages/runtime/src/systems/waterNormals.ts',
  ],
  needs: [],
  bench: {
    unit: (index) => onGrid(createWaterEntity(), index, 60, 0.1),
    count: { node: 10, app: 1 },
    settleFrames: 1,
    bytesPerFrame: 64,
  },
};
