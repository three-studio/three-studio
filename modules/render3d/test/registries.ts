import { activateCore } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';

/**
 * A game's registries with what a 3D scene is made of in them, activated as the
 * player's root does: layer by layer, the kernel first. The window's are in
 * `windowRegistries.ts` and a project's in `backendRegistries.ts`, apart, so
 * that what runs a game loads nothing of either.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  return registries;
}
