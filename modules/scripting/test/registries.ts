import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingRuntime from '@three-studio/scripting/runtime';

/**
 * A game's registries with scripts in them, and what the scripts here read and
 * write, activated as the player's root does: layer by layer, the kernel first.
 * The window's are in `windowRegistries.ts` and an open project's in
 * `backendRegistries.ts`, apart, so that what runs a game loads neither the
 * editor nor what compiles.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  scriptingCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  scriptingRuntime.activate(registries);
  return registries;
}

/** Core's registries as a build without this module makes them: the kernel alone. */
export function kernelRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
