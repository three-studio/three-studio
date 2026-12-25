import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '../../src/registries';

/** A game's registries with physics in them, activated as the player's root does. */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  activateRuntime(registries);
  return registries;
}
