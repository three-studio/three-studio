import { createEntity } from '@three-studio/core';
import type { Feature } from '../feature';

/** The kernel on the base scene, its units entities of nothing: what every other is compared with. */
export const base = {
  id: 'base',
  registers: [],
  sources: [],
  needs: ['render3d'],
  bench: {
    unit: () => createEntity('Empty'),
    count: { node: 1000, app: 0 },
    settleFrames: 0,
    bytesPerFrame: 64,
  },
} satisfies Feature;
