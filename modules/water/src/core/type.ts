import { defineComponent } from '@three-studio/core';
import { waterSchema } from './schema';

/** A water surface: see `waterSchema`. */
export const waterType = defineComponent({
  id: 'water',
  label: 'Water',
  order: 130,
  version: 1,
  schema: waterSchema,
  runtime: true,
  addable: true,
});
