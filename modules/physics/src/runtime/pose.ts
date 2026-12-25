import { jointFrame, type JointComponent } from '@three-studio/physics/core';
import { Matrix4, Quaternion, Vector3, type Object3D } from 'three/webgpu';

/*
 * Poses, between the world physics reads them in and the scene graph three
 * draws from: an entity's as physics reads it, a joint's on it, and a body's
 * put back onto its entity. The one place each is worked out, for the bodies
 * and for what the editor draws of them.
 */

/** A world pose: where a joint holds, its X along the axis it frees. */
export interface JointPose {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
}

/** An entity's world pose and scale, as physics reads them. */
export interface EntityPose {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
  readonly scale: Vector3;
}

/**
 * Where a joint on an entity at this world pose and scale holds: the entity's
 * pose composed with the joint's anchor and axis on it, the pose's X along the
 * axis.
 */
export function holdingPose(entity: EntityPose, joint: JointComponent): JointPose {
  const { anchor, axis } = jointFrame(joint, [entity.scale.x, entity.scale.y, entity.scale.z]);
  return {
    position: new Vector3(...anchor).applyQuaternion(entity.quaternion).add(entity.position),
    quaternion: new Quaternion().setFromUnitVectors(UNIT_X, new Vector3(...axis)).premultiply(entity.quaternion),
  };
}

const UNIT_X = new Vector3(1, 0, 0);

/**
 * Where a joint on this object holds, in the world: its entity's pose as
 * physics reads it, composed with the joint's anchor and axis on it, the
 * pose's X along the axis.
 *
 * On the barrel for the editor's joint gizmo, drawn where this builds it, as
 * `worldPose` is for the collider outline.
 */
export function jointPose(object: Object3D, joint: JointComponent): JointPose {
  const entity = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() };
  worldPose(object, entity.position, entity.quaternion, entity.scale);
  return holdingPose(entity, joint);
}

/**
 * An entity's world pose as physics reads it: its world matrix decomposed, the
 * rotation made unit length.
 *
 * Under a parent scaled unevenly, with the entity turned inside it, the world
 * matrix is sheared, and three hands back a rotation 0.933 long. The solver
 * normalises nothing it is given, and stretched every offset that rotation
 * turned by its square: a box centred 2 m above such an entity held a ball at
 * 2.82 instead of 3. No shape can follow a shear; the collider is the one of
 * the decomposed pose, whose scale is the length of each axis of the world
 * matrix, Unity's lossy scale.
 *
 * On the barrel for the editor's collider outline, which must be drawn at the
 * pose the collider is built at: worked out a second way, the two parted under
 * exactly this shear.
 */
export function worldPose(
  object: Object3D,
  position: Vector3,
  quaternion: Quaternion,
  scale: Vector3,
): void {
  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(position, quaternion, scale);
  quaternion.normalize();
}

const _parentInverse = new Matrix4();
const _parentQuaternion = new Quaternion();

/**
 * Places an object at a world transform while preserving its parenting.
 *
 * Physics reports world space, but the scene graph stores local transforms, so
 * writing the result straight onto `position` would double-apply any ancestor's
 * transform. Without a rotation the object is moved, and keeps its own.
 */
export function applyWorldTransform(
  object: Object3D,
  worldPosition: Vector3,
  worldQuaternion?: Quaternion,
): void {
  const parent = object.parent;
  if (!parent) {
    object.position.copy(worldPosition);
    if (worldQuaternion) object.quaternion.copy(worldQuaternion);
    return;
  }

  parent.updateWorldMatrix(true, false);
  _parentInverse.copy(parent.matrixWorld).invert();

  object.position.copy(worldPosition).applyMatrix4(_parentInverse);
  if (!worldQuaternion) return;
  // A scratch no caller can be holding. This read the parent's rotation into
  // the scratch a body's `draw` passes in as `worldQuaternion`: the body's
  // rotation was overwritten before it was used, every body the solver turned
  // was drawn at the identity, and a rolling ball was drawn sliding.
  parent.getWorldQuaternion(_parentQuaternion);
  object.quaternion.copy(_parentQuaternion).invert().multiply(worldQuaternion);
}
