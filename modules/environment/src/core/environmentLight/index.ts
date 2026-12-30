import { defineComponent } from '@three-studio/core';
import { environmentLightSchema } from './schema';

/** The light all around a scene: see `environmentLightSchema`. */
export const environmentLightType = defineComponent({
  id: 'environmentLight',
  label: 'Environment Light',
  order: 160,
  version: 1,
  schema: environmentLightSchema,
  runtime: true,
  addable: true,
  placeable: () => false,
  onePerScene: true,
});
