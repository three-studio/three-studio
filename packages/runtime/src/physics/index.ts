/*
 * What physics gives the rest of the game, and all it gives: the package's
 * barrel hands this on whole, and the player's controller comes through here
 * as a module does through the package. Our own types only: nothing of
 * Rapier's.
 */

export { PhysicsWorld, applyWorldTransform, jointPose, worldPose } from './PhysicsWorld';
export type { DebugLines } from './PhysicsWorld';
export { collisionsOf, physicsDebugLines, physicsOf } from './physicsOf';
export type { PhysicsScriptMembers, ScriptPhysics } from './scriptMembers';
export { collectVertices, ownMeshes } from './meshShape';
export type {
  BodyHandle,
  CharacterController,
  CharacterSettings,
  Collision,
  JointHandle,
  PhysicsApi,
  QuatLike,
  QueryFilter,
  QueryOptions,
  RaycastHit,
  Touch,
  Vec3Like,
} from './PhysicsApi';
