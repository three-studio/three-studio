import type { EntityDoc, EntityId } from '@three-studio/core';
import type { Object3D } from 'three/webgpu';
import type { Collision } from './PhysicsApi';

/*
 * What the world and the solver's folder both name, in a file of its own so
 * that neither imports the other for a type.
 */

/** Whose a collider is, which an event or a query names it by. */
export interface ColliderOwner {
  /** The entity it was built from: its record, kept so that one destroyed since is still named. */
  readonly entity: EntityDoc;
  /** That entity's container, whose own meshes a mesh collider is built from. */
  readonly object: Object3D;
  /** The entity whose body it rides: the same one on its own body. */
  readonly body: EntityId;
}

/**
 * Two colliders that started or stopped touching in a tick, by entity, named
 * after the hook that hears it: the solver's handles stay in its folder. A
 * trigger is a pair with a sensor in it, an overlap with no contact to
 * describe.
 */
export type PhysicsEvent = { readonly a: ColliderOwner; readonly b: ColliderOwner } & (
  | {
      readonly kind: 'collisionEnter';
      /** Seen from `a`: `b` is pushed the other way. */
      readonly contact: Omit<Collision, 'other'>;
    }
  | { readonly kind: 'collisionExit' | 'triggerEnter' | 'triggerExit' }
);

/**
 * What the solver's debug view draws: line segments, two points of three floats
 * each in `vertices`, and an RGBA colour of four floats per point in `colors` —
 * the solver's own, which tell fixed, dynamic and kinematic bodies apart and
 * dim a sleeping one.
 */
export interface DebugLines {
  readonly vertices: Float32Array;
  readonly colors: Float32Array;
}
