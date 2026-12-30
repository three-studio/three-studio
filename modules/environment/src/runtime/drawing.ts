import { fixedId } from '@three-studio/core';
import { defineDrawing } from '@three-studio/runtime';
import { capturesOf } from './radiance';

/** Has the light of a sky that goes on changing captured before a draw, as often as it may be: no component is told of a frame. */
export const lightCaptures = defineDrawing({
  id: fixedId('drawing', 'environment'),
  order: 20,
  create: ({ renderer }) => ({
    renderPrep() {
      if (renderer !== null) capturesOf(renderer).refresh();
    },
    dispose() {},
  }),
});
