import { activateCore, createCoreRegistries, type CoreRegistries } from '@three-studio/core';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as playerControllerCore from '@three-studio/player-controller/core';
import * as playerControllerRuntime from '@three-studio/player-controller/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';

/**
 * A game's registries with the player in them, activated as the player's root
 * does: layer by layer, the kernel first, then physics. The window's are in
 * `windowRegistries.ts`, apart, so that what runs a game loads nothing of the
 * editor.
 */
export function gameRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  physicsCore.activate(registries);
  playerControllerCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  physicsRuntime.activate(registries);
  playerControllerRuntime.activate(registries);
  return registries;
}

/** Core's registries as a build without this module makes them: the kernel alone. */
export function kernelRegistries(): CoreRegistries {
  const registries = createCoreRegistries();
  activateCore(registries);
  return registries;
}
