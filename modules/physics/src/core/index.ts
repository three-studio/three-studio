import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { colliderType } from './collider';
import type { ColliderComponent } from './collider/schema';
import { PhysicsMaterialImporter } from './importer';
import { jointType } from './joint';
import type { JointComponent } from './joint/schema';
import { physicsMaterialKind } from './kind';
import { rigidbodyType } from './rigidbody';
import type { RigidBodyComponent } from './rigidbody/schema';
import { physicsGravity, physicsLayers } from './settings';

/*
 * Physics, the core part: a scene's bodies, their colliders and the joints
 * between them, the physics material, and the project's gravity and collision
 * layers.
 */

declare module '@three-studio/core' {
  interface ComponentTypes {
    rigidbody: RigidBodyComponent;
    collider: ColliderComponent;
    joint: JointComponent;
  }
}

/** Registers physics' component types, asset kind, importer and settings. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(rigidbodyType),
    registries.components.register(colliderType),
    registries.components.register(jointType),
    registries.assetKinds.register(physicsMaterialKind),
    registries.importers.register(new PhysicsMaterialImporter()),
    registries.settings.register(physicsGravity),
    registries.settings.register(physicsLayers),
  ]);
}

export { colliderType, jointType, physicsGravity, physicsLayers, physicsMaterialKind, rigidbodyType };
export { bodyOf, collidersOfBody, jointEnds, physicsBodies, type JointEnds } from './bodies';
export { shapeDrawnBy } from './collider';
export {
  colliderGeometry,
  fitColliderShape,
  originAboveFeet,
  type BuiltShape,
  type ColliderGeometry,
} from './collider/geometry';
export { colliderShapeField, createColliderShape } from './collider/schema';
export type { ColliderComponent, ColliderShape, ColliderShapeKind, ColliderShapeOf, MeshBuild } from './collider/schema';
export { jointFrame } from './joint/frame';
export { createJointMotion, jointMotionField } from './joint/schema';
export type { JointComponent, JointKind, JointLimits, JointMotion, JointMotionOf, JointMotor } from './joint/schema';
export { PHYSICS_MATERIAL_ASSET_VERSION, type PhysicsMaterialSettings } from './kind';
export {
  DEFAULT_LAYER_ID,
  MAX_COLLISION_LAYERS,
  collisionLayerField,
  createDefaultLayer,
  layerNamesProblem,
  layersTouch,
  setLayersTouch,
  type CollisionLayer,
} from './layers';
export {
  conformPhysicsMaterial,
  createPhysicsMaterial,
  linkedPhysicsMaterial,
  type CombineRule,
  type PhysicsMaterialDef,
} from './physicsMaterial';
export type { BodyType, RigidBodyComponent } from './rigidbody/schema';
export { PHYSICS_CATEGORY } from './settings';
