import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { lightCaptures } from './drawing';
import { environmentLightSystem } from './environmentLight/system';
import { fogSystem } from './fog/system';
import { skySystem } from './sky/system';

/* What surrounds a scene, the runtime part: how a sky, the light all around and a fog are drawn, in the edit view and in a game. */

/** Registers the three systems and the drawing. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.systems.register(skySystem),
    registries.systems.register(environmentLightSystem),
    registries.systems.register(fogSystem),
    registries.drawings.register(lightCaptures),
  ]);
}
