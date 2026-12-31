import { createEntity, defineStarter, fixedId } from '@three-studio/core';
import { skyType } from './sky';

/**
 * What surrounds every new scene: the grey that one with no sky is drawn on, in
 * an entity that shows where to change it.
 */
export const starter = defineStarter({
  id: fixedId('starter', 'environment'),
  order: 20,
  scenes: 'every',
  entities: () => [createEntity('Environment', [skyType.create()])],
});
