import type { Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { waterSystem } from './system';

/* Water, the runtime part: the system that draws a surface, in the edit view and in a game. */

/** Registers the system that draws water. Disposing takes it out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return registries.systems.register(waterSystem);
}
