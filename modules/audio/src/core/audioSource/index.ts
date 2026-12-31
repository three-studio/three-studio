import { defineComponent } from '@three-studio/core';
import { audioSourceSchema } from './schema';

/** A sound the game plays: see `audioSourceSchema`. */
export const audioSourceType = defineComponent({
  id: 'audioSource',
  label: 'Audio Source',
  order: 80,
  version: 1,
  schema: audioSourceSchema,
  runtime: true,
  addable: true,
});
