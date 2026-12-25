import type { BuiltShape, CombineRule, PhysicsMaterialDef } from '@three-studio/physics/core';
import type { QuatLike, Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ColliderOwner } from '../types';
import { describeShape, type MeshVertices } from './shapes';

/** A collider as the world works it out: plain values, at its entity's world scale. */
export interface ColliderBuild {
  /** As core's `colliderGeometry` measures it, for the type of the body it rides. */
  readonly shape: BuiltShape;
  /** The shape's middle on that body, and its turn there. */
  readonly position: Readonly<Vec3Like>;
  readonly rotation: Readonly<QuatLike>;
  readonly material: PhysicsMaterialDef;
  /** Its collision layer's id. */
  readonly layer: string;
  readonly isSensor: boolean;
  /**
   * A mesh shape's vertices, at the shape's scale; `null` when its entity draws
   * none. Asked for only when a mesh is built: they are gathered from three's
   * objects each time.
   */
  readonly vertices: () => MeshVertices | null;
}

/** A collider the solver holds, and whose it is. */
export class SolverCollider {
  readonly #collider: RAPIER.Collider;
  readonly #groupsOf: (layerId: string) => number;
  #isSensor: boolean;

  constructor(
    world: RAPIER.World,
    body: RAPIER.RigidBody,
    /** Whom an event or a query names for it. */
    readonly owner: ColliderOwner,
    build: ColliderBuild,
    groupsOf: (layerId: string) => number,
  ) {
    this.#groupsOf = groupsOf;
    this.#isSensor = build.isSensor;
    this.#collider = world.createCollider(describeCollider(build, groupsOf(build.layer)), body);
  }

  /** Rapier's own, for this folder's classes alone. */
  static rapierOf(collider: SolverCollider): RAPIER.Collider {
    return collider.#collider;
  }

  /** Whether it is a zone and not matter, as it was last built or tuned. */
  get isSensor(): boolean {
    return this.#isSensor;
  }

  /**
   * Given a build's values, its handle kept: whoever names it still does, a
   * character sweeps its tuned shape on its tuned layer, and the queries find
   * it as tuned from the next tick.
   *
   * `keepShape` keeps the shape it has where the build would only make the same
   * one again. That is worth asking of a mesh, built from its vertices, which a
   * friction slider must not pay at every step of a drag; Rapier builds any
   * other shape in no time.
   */
  tune(build: ColliderBuild, keepShape: boolean): void {
    const collider = this.#collider;
    const desc = describeCollider(build, this.#groupsOf(build.layer), keepShape ? collider.shape : undefined);
    if (desc.shape !== collider.shape) collider.setShape(desc.shape);
    // The offset whether it moved or not. Rapier keeps a contact's friction and
    // bounce from when it was made: a box resting on a slope held at friction
    // 0 until its collider's offset was set again, which remade its contacts
    // with the new values, and reported no event.
    collider.setTranslationWrtParent(desc.translation);
    collider.setRotationWrtParent(desc.rotation);
    collider.setFriction(desc.friction);
    collider.setRestitution(desc.restitution);
    collider.setFrictionCombineRule(desc.frictionCombineRule);
    collider.setRestitutionCombineRule(desc.restitutionCombineRule);
    collider.setSensor(desc.isSensor);
    this.#isSensor = desc.isSensor;
    collider.setCollisionGroups(desc.collisionGroups);
    collider.setActiveEvents(desc.activeEvents);
    collider.setActiveCollisionTypes(desc.activeCollisionTypes);
  }
}

/**
 * Each rule as Rapier names it. When two colliders name different ones, Rapier
 * takes the later one here, which is the order the document's are written in.
 */
const COMBINE_RULES: Record<CombineRule, RAPIER.CoefficientCombineRule> = {
  average: RAPIER.CoefficientCombineRule.Average,
  min: RAPIER.CoefficientCombineRule.Min,
  multiply: RAPIER.CoefficientCombineRule.Multiply,
  max: RAPIER.CoefficientCombineRule.Max,
};

/**
 * The pairs a sensor is checked in: Rapier's default ones, which need a
 * dynamic body on one side, and a kinematic body meeting a fixed or another
 * kinematic one. With the default alone a fixed sensor never saw the player,
 * whose body is kinematic, walk through it. So a trigger sees whatever moves —
 * the player, a script's character, a moving platform —, as in Unity's matrix,
 * and two fixed colliders still never meet.
 */
const SENSOR_PAIRS =
  RAPIER.ActiveCollisionTypes.DEFAULT |
  RAPIER.ActiveCollisionTypes.KINEMATIC_FIXED |
  RAPIER.ActiveCollisionTypes.KINEMATIC_KINEMATIC;

/**
 * A collider as Rapier takes it, on one desc that the build creates and a tune
 * reads: its shape at its place on its body, its material's values, its layer's
 * groups and the events it reports.
 *
 * Around `shape` when one is given: the shape a built collider has, which a
 * tune keeps where it would only build the same one again.
 */
function describeCollider(build: ColliderBuild, groups: number, shape?: RAPIER.Shape): RAPIER.ColliderDesc {
  const { position, rotation, material, isSensor } = build;
  return (
    (shape ? new RAPIER.ColliderDesc(shape) : describeShape(build.shape, build.vertices))
      .setTranslation(position.x, position.y, position.z)
      .setRotation(rotation)
      .setFriction(material.friction)
      .setRestitution(material.restitution)
      .setFrictionCombineRule(COMBINE_RULES[material.frictionCombine])
      .setRestitutionCombineRule(COMBINE_RULES[material.restitutionCombine])
      .setSensor(isSensor)
      // Every collider, not the sensors alone: one matrix decides what
      // touches, what a sensor sees and what a character sweeps, its
      // collider's groups being its sweep's filter. Rapier tests the groups
      // beside a sensor's active types, not instead of them: a fixed sensor
      // with the kinematic pairs above saw nothing on a layer its own ignores.
      .setCollisionGroups(groups)
      // Every collider asks. Rapier reports a pair when either side does, so
      // what a pair reports never depends on which side asked; and only when
      // it changes, so a scene at rest reports nothing.
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setActiveCollisionTypes(isSensor ? SENSOR_PAIRS : RAPIER.ActiveCollisionTypes.DEFAULT)
  );
}
