import { findComponent } from '@three-studio/core';
import { physicsOf } from '@three-studio/physics/runtime';
import { inputOf, type BehaviourDefinition } from '@three-studio/runtime';
import { PlayerController } from './PlayerController';
import { holdTouchControls } from './touch';

export const playerControllerBehaviour: BehaviourDefinition = {
  id: 'playerController',
  order: 30,
  create(target, world) {
    if (target.component.type !== 'playerController') return null;
    // A player nobody can drive is no player: a world handed no element to
    // listen on is a test's, and one that presses nothing.
    const input = inputOf(world);
    if (input === null) return null;
    return new PlayerController(
      target.component,
      target.object,
      input,
      physicsOf(world),
      target.entity.id,
      // The entity's first collider, the one its character sweeps — so an
      // entity carrying two cannot have the camera measuring from one and the
      // character sweeping the other.
      findComponent(world.document, target.entity.id, 'collider'),
      (mode) => holdTouchControls(world, mode),
    );
  },
};
