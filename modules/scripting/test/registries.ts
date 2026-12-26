import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingRuntime from '@three-studio/scripting/runtime';

/**
 * A game's registries with scripts in them, activated as the player's root
 * does: layer by layer, the kernel first. The window's are in
 * `windowRegistries.ts` and an open project's in `backendRegistries.ts`, apart,
 * so that what runs a game loads neither the editor nor what compiles.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  scriptingCore.activate(registries);
  activateRuntime(registries);
  scriptingRuntime.activate(registries);
  return registries;
}

/** Core's registries as a build without this module makes them: the kernel alone. */
export function kernelRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
