import { defineComponent } from '@three-studio/core';
import { collidersOfBody } from '../bodies';
import { rigidBodySchema } from './schema';

/** A body physics moves: see `rigidBodySchema`. */
export const rigidBodyType = defineComponent({
  id: 'rigidBody',
  label: 'Rigid Body',
  order: 50,
  version: 1,
  schema: rigidBodySchema,
  runtime: true,
  addable: true,
  requires: [
    {
      // A body with no collider passes through the world. Its colliders may be
      // on its children, which ride it, and then it brings none of its own.
      type: 'collider',
      metElsewhere: (scene, entityId) => collidersOfBody(scene, entityId).length > 0,
    },
  ],
});
