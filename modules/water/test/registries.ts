import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';
import * as waterCore from '@three-studio/water/core';
import * as waterRuntime from '@three-studio/water/runtime';

/**
 * A game's registries with water in them, activated as the player's root does:
 * layer by layer, the kernel first. The window's are in `windowRegistries.ts`,
 * apart, so that what runs a game loads nothing of the editor.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  waterCore.activate(registries);
  activateRuntime(registries);
  waterRuntime.activate(registries);
  return registries;
}
