import { defineComponent } from '@three-studio/core';
import { cameraSchema } from './schema';

/** A camera the game can look through: see `cameraSchema`. */
export const cameraType = defineComponent({
  id: 'camera',
  label: 'Camera',
  order: 40,
  version: 1,
  schema: cameraSchema,
  runtime: true,
  addable: true,
});
