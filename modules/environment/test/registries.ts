import { activateCore } from '@three-studio/core';
import * as environmentCore from '@three-studio/environment/core';
import * as environmentRuntime from '@three-studio/environment/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';

/**
 * A game's registries with what surrounds a scene in them, activated as the
 * player's root does: layer by layer, the kernel first. The window's are in
 * `windowRegistries.ts`, apart, so that what runs a game loads nothing of the
 * editor.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  environmentCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  environmentRuntime.activate(registries);
  return registries;
}
