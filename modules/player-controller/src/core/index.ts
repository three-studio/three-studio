import type { CoreRegistries, Disposable } from '@three-studio/core';
import type { PlayerControllerComponent } from './schema';
import { playerControllerType } from './type';

/* The player controller, the core part: the component type, as data, and the body and the collider it brings. */

declare module '@three-studio/core' {
  interface ComponentTypes {
    playerController: PlayerControllerComponent;
  }
}

/** Registers the player controller type. Disposing takes it out again. */
export function activate(registries: CoreRegistries): Disposable {
  return registries.components.register(playerControllerType);
}

export { playerControllerType };
export type { PlayerControllerComponent };
export type { TouchControlsMode } from './schema';
