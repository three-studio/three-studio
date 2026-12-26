import { defineComponent } from '@three-studio/core';
import { scriptSchema } from './schema';

/** A user script and its declared properties: see `scriptSchema`. */
export const scriptType = defineComponent({
  id: 'script',
  label: 'Script',
  order: 100,
  version: 1,
  schema: scriptSchema,
  runtime: true,
  addable: true,
  // Each script is a behaviour of its own, and an entity may run several.
  multiple: true,
});
