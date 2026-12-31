import { defineComponent } from '@three-studio/core';
import { skySchema } from './schema';

/** What is behind a scene: see `skySchema`. */
export const skyType = defineComponent({
  id: 'sky',
  label: 'Sky',
  order: 150,
  version: 1,
  schema: skySchema,
  runtime: true,
  addable: true,
  placeable: () => false,
  onePerScene: true,
});
