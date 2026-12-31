import { createWaterEntity } from '@three-studio/water/core';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';

/** One surface in the app: it draws the scene a second time, reflected. */
export const bench: ModuleBench = {
  unit: (index) => onGrid(createWaterEntity(), index, 60, 0.1),
  count: { node: 10, app: 1 },
  settleFrames: 1,
  bytesPerFrame: 64,
};
