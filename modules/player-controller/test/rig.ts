import {
  colliderType,
  createColliderShape,
  createEntity,
  rigidbodyType,
  type BodyType,
  type EntityTemplate,
  type Vec3,
} from '@three-studio/core';
import { playerControllerType, type PlayerControllerComponent } from '@three-studio/player-controller/core';
import { physicsRigOn } from '../../../packages/runtime/test/physics/rig';
import { gameRegistries } from './registries';

/** Physics' rig, its world running a game with the player in it. */
export const physicsRig = physicsRigOn(gameRegistries());

/**
 * What Add Component ▸ Player Controller builds on an empty entity: the
 * controller, a 1.70 m capsule and a kinematic body. It faces −z.
 */
export function player(
  position: Vec3,
  {
    controller,
    bodyType = 'kinematicPosition',
  }: { controller?: Partial<PlayerControllerComponent>; bodyType?: BodyType } = {},
): EntityTemplate {
  const template = createEntity('Player', [
    { ...playerControllerType.create(), ...controller },
    {
      ...colliderType.create(),
      shape: { ...createColliderShape('capsule'), radius: 0.3, height: 1.7 },
    },
    { ...rigidbodyType.create(), bodyType },
  ]);
  template.entity.transform.position = position;
  return template;
}
