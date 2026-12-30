import { defineComponent } from '@three-studio/core';
import { fogSchema } from './schema';

/** The fog of a scene: see `fogSchema`. */
export const fogType = defineComponent({
  id: 'fog',
  label: 'Fog',
  order: 170,
  version: 1,
  schema: fogSchema,
  runtime: true,
  addable: true,
  placeable: () => false,
  onePerScene: true,
});
