import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { physicsScriptMembers } from './scriptMembers';
import { physicsSubsystem } from './subsystem';

/*
 * Physics, the runtime part: Rapier's world in each world that plays, and
 * `this.body`, `this.physics` and the collision hooks for scripts. What it
 * gives the rest of a game is below, in our own types: nothing of Rapier's.
 */

/** Registers physics' subsystem and script members. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.subsystems.register(physicsSubsystem),
    registries.scriptMembers.register(physicsScriptMembers),
  ]);
}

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
  QueryFilter,
  QueryOptions,
  RaycastHit,
  Touch,
} from './PhysicsApi';
