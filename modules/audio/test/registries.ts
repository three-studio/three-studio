import * as audioCore from '@three-studio/audio/core';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';

/**
 * A game's registries with audio in them, and the cameras it is heard from,
 * activated as the player's root does: layer by layer, the kernel first. The
 * window's are in `windowRegistries.ts`, apart, so that what measures audio in a
 * game loads nothing of the editor.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  audioCore.activate(registries);
  render3dCore.activate(registries);
  activateRuntime(registries);
  audioRuntime.activate(registries);
  render3dRuntime.activate(registries);
  return registries;
}

/** Core's registries as a build without this module makes them: the kernel alone. */
export function kernelRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
