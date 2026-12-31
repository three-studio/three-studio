import { defineComponent } from '@three-studio/core';
import { audioListenerSchema } from './schema';

/** What the game hears through: see `audioListenerSchema`. */
export const audioListenerType = defineComponent({
  id: 'audioListener',
  label: 'Audio Listener',
  order: 90,
  version: 1,
  schema: audioListenerSchema,
  runtime: true,
  addable: true,
});
