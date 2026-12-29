import { defineComponent } from '@three-studio/core';
import { modelSchema } from './schema';

/**
 * An imported model: see `modelSchema`. Not offered by Add Component — it
 * comes from dropping a file, and an empty one would point at nothing.
 */
export const modelType = defineComponent({
  id: 'model',
  label: 'Model',
  order: 20,
  version: 1,
  schema: modelSchema,
  runtime: true,
  addable: false,
});
