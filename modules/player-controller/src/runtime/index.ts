import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { playerControllerBehaviour } from './behaviour';
import { PlayerController } from './PlayerController';
import { playerSubsystem } from './subsystem';

/* The player controller, the runtime part: what drives a player in a game, and what its author is told. */

/** Registers the player's behaviour and its warnings. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.behaviours.register(playerControllerBehaviour),
    registries.subsystems.register(playerSubsystem),
  ]);
}

export { PlayerController };
