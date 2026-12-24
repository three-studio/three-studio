import * as audioCore from '@three-studio/audio/core';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';

/**
 * A game's registries with audio in them, activated as the player's root does:
 * layer by layer, the kernel first. The window's are in `windowRegistries.ts`,
 * apart, so that what measures audio in a game loads nothing of the editor.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  audioCore.activate(registries);
  activateRuntime(registries);
  audioRuntime.activate(registries);
  return registries;
}

/** Core's registries as a build without this module makes them: the kernel alone. */
export function kernelRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
