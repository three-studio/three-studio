import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { physicsScriptMembers } from './scriptMembers';
import { physicsSubsystem } from './subsystem';

/*
 * Physics, the runtime part: a solver in each world that plays, and
 * `this.body`, `this.physics` and the collision hooks for scripts. What it
 * gives the rest of a game is below, in our own types: nothing of the solver's.
 */

/** Registers physics' subsystem and script members. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.subsystems.register(physicsSubsystem),
    registries.scriptMembers.register(physicsScriptMembers),
  ]);
}

export { PhysicsWorld } from './PhysicsWorld';
export { applyWorldTransform, jointPose, worldPose } from './pose';
export type { DebugLines } from './types';
export { collisionsOf, physicsDebugLines, physicsOf } from './physicsOf';
export type { PhysicsScriptMembers, ScriptPhysics } from './scriptMembers';
export { collectVertices, ownGeometries, sameGeometries } from './meshes';
export type {
  BodyHandle,
  CharacterController,
  CharacterSettings,
  Collision,
  JointHandle,
  PhysicsApi,
  QueryFilter,
  QueryOptions,
  RaycastHit,
  Touch,
} from './PhysicsApi';
