import { defineComponent } from '@three-studio/core';
import { particleEmitterSchema } from './schema';

/**
 * A stream of billboarded particles.
 *
 * Written as a schema: its blank component, its decoder and the sprite it
 * names — so the exporter ships it, the loading bar counts it, and deleting it
 * does not claim nothing uses it — all come from `particleEmitterSchema`, and
 * nothing here repeats a field.
 */
export const particleEmitterType = defineComponent({
  id: 'particleEmitter',
  label: 'Particles',
  order: 140,
  version: 1,
  schema: particleEmitterSchema,
  runtime: true,
  addable: true,
});
