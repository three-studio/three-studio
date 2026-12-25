import {
  colliderType,
  createColliderShape,
  createComponentForEntity,
  createEntity,
  createMeshEntity,
  jointType,
  physicsMaterialKind,
  playerControllerType,
  rigidbodyType,
  type AssetId,
  type BodyType,
  type ColliderComponent,
  type ComponentOfType,
  type ComponentType,
  type EntityId,
  type EntityTemplate,
  type GeometryKind,
  type JointComponent,
  type PhysicsMaterialDef,
  type PlayerControllerComponent,
  type RigidBodyComponent,
  type SettingsValues,
  type Vec3,
} from '@three-studio/core';
import { Quaternion, Vector3 } from 'three/webgpu';
import { held } from '../../../core/test/fixtures';
import type { BodyHandle, Collision, Touch } from '../../src/physics/PhysicsApi';
import { collisionsOf, physicsOf } from '../../src/physics/physicsOf';
import type { RuntimeRegistries } from '../../src/registries';
import type { World } from '../../src/world/World';
import { worldRigOn, type Pose, type WorldRig, type WorldRigOptions } from '../worldRig';
import { gameRegistries } from './registries';

export { nest } from '../../../core/test/fixtures';
export { bundleOf, standInForTheBrowser, takeTheBrowserBack, withScript } from '../worldRig';

const registries = gameRegistries();

/*
 * The kernel's world rig with real Rapier in it, and the bodies, colliders,
 * joints and players physics' tests put there.
 *
 * The world rather than a binder and a physics world beside it: Play, a device
 * and an exported build all run this `World`, so a test that drove physics on its
 * own would test an order of calls no game ever makes.
 */

export interface PhysicsRig extends WorldRig {
  /**
   * Where the solver holds its body, read through the API a behaviour reads it
   * through.
   *
   * Where it is drawn is up to a tick behind, for a body drawn between ticks,
   * which a new body and a character are. A test comparing the two builds its
   * bodies with `{ interpolate: false }`, or compares them at rest.
   */
  solved(entityId: EntityId): Pose;
  /** The entity's body, as a behaviour is handed it. */
  body(entityId: EntityId): BodyHandle;
}

/**
 * These entities in a running world, disposed when the test finishes, with the
 * project's physics materials by asset id.
 */
export type PhysicsRigMaker = (
  entities: readonly EntityTemplate[],
  settings?: SettingsValues,
  physicsMaterials?: ReadonlyMap<AssetId, PhysicsMaterialDef>,
) => Promise<PhysicsRig>;

/** A rig whose world runs on a game's systems and behaviours, as a root activates them. */
export const physicsRig: PhysicsRigMaker = physicsRigOn(registries);

/** Rigs whose worlds run on these registries, physics among them: see `worldRigOn`. */
export function physicsRigOn(
  registries: RuntimeRegistries,
  options: Omit<WorldRigOptions, 'libraries'> = {},
): PhysicsRigMaker {
  return async (entities, settings, physicsMaterials = new Map()) => {
    const libraries = [held(physicsMaterialKind, physicsMaterials)];
    const rig = await worldRigOn(registries, { ...options, libraries })(entities, settings);
    const body = (entityId: EntityId): BodyHandle => {
      const built = physicsOf(rig.world)?.body(entityId);
      if (!built) throw new Error(`No body was built for "${entityId}".`);
      return built;
    };
    return {
      ...rig,
      solved(entityId) {
        const { position, rotation } = body(entityId);
        return {
          position: new Vector3(position.x, position.y, position.z),
          // Unit length only to within Rapier's single precision, and an angle
          // read off a dot product (`angleTo`) turns a norm 3e-8 short of one
          // into half a milliradian between two poses that are the same.
          quaternion: new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w).normalize(),
        };
      },
      body,
    };
  };
}

const HOOKS = {
  collisionEnter: 'onCollisionEnter',
  collisionExit: 'onCollisionExit',
  triggerEnter: 'onTriggerEnter',
  triggerExit: 'onTriggerExit',
} as const satisfies Record<Touch['kind'], string>;

/** What a touch is named by: the hook a script hears it through. */
export type Hook = (typeof HOOKS)[Touch['kind']];

/** One thing an entity's Colliders heard: whom from, by id, and the contact of a collision that begins. */
export interface Heard {
  readonly hook: Hook;
  readonly other: string;
  readonly collision?: Collision;
}

/** What the Ears of a file's worlds heard. */
export interface Ears {
  /** What the entity's Ear heard in this rig's world, in order: a test empties it before what it is about. */
  heard(rig: WorldRig, entity: EntityTemplate): Heard[];
  /** Each hook it heard, and whom from. */
  said(rig: WorldRig, entity: EntityTemplate): readonly (readonly [Hook, string])[];
}

/**
 * An Ear on every Collider of these registries' worlds. It listens on physics'
 * channel from its making to its going, which is how a module's behaviour hears
 * collisions.
 */
export function earOnEachCollider(registries: RuntimeRegistries): Ears {
  const heardIn = new WeakMap<World, Map<EntityId, Heard[]>>();
  const heardBy = (world: World, entityId: EntityId): Heard[] => {
    const inWorld = heardIn.get(world) ?? new Map<EntityId, Heard[]>();
    heardIn.set(world, inWorld);
    const heard = inWorld.get(entityId) ?? [];
    inWorld.set(entityId, heard);
    return heard;
  };
  registries.behaviours.register({
    id: 'collider',
    order: 90,
    create: ({ entity }, world) => {
      const listening = collisionsOf(world)?.listen(entity.id, (touch) => {
        const hook = HOOKS[touch.kind];
        const heard = heardBy(world, entity.id);
        if (touch.kind === 'collisionEnter') {
          const { collision } = touch;
          heard.push({ hook, other: collision.other.id, collision });
        } else heard.push({ hook, other: touch.other.id });
      });
      return { dispose: () => listening?.dispose() };
    },
  });
  return {
    heard: ({ world }, { entity }) => heardBy(world, entity.id),
    said: ({ world }, { entity }) => heardBy(world, entity.id).map(({ hook, other }) => [hook, other]),
  };
}

/** A collider-only 40 × 1 × 40 box, its top face through the origin, tilted about z. */
export function ground(tiltDegrees = 0): EntityTemplate {
  const tilt = (tiltDegrees * Math.PI) / 180;
  const template = createEntity('Ground', [
    { ...colliderType.create(), shape: { ...createColliderShape('box'), size: [40, 1, 40] } },
  ]);
  // Half its thickness below the surface along the tilted normal, so whatever
  // the tilt the slope passes through the origin, and a body placed above it
  // has the same drop.
  template.entity.transform.position = [0.5 * Math.sin(tilt), -0.5 * Math.cos(tilt), 0];
  template.entity.transform.rotation = [0, 0, tilt];
  return template;
}

/**
 * A primitive with a dynamic rigid body, of these settings, and the collider
 * `createComponentForEntity` guesses for it.
 */
export function withBody(
  kind: GeometryKind,
  position: Vec3,
  body?: Partial<RigidBodyComponent>,
): EntityTemplate {
  const template = createMeshEntity(kind);
  template.components.push(
    { ...rigidbodyType.create(), ...body },
    createComponentForEntity(registries, 'collider', template.components),
  );
  template.entity.transform.position = position;
  return template;
}

/** A primitive with the collider `createComponentForEntity` guesses for it, and no body: `withBody`'s sibling. */
export function withCollider(kind: GeometryKind, position: Vec3): EntityTemplate {
  const template = createMeshEntity(kind);
  template.components.push(createComponentForEntity(registries, 'collider', template.components));
  template.entity.transform.position = position;
  return template;
}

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

/**
 * The template, holding a Joint: a hinge to the world unless `joint` says
 * otherwise. A test names the other side by its template's entity id.
 */
export function withJoint(template: EntityTemplate, joint?: Partial<JointComponent>): EntityTemplate {
  template.components.push({ ...jointType.create(), ...joint });
  return template;
}

/** Collider-only level geometry, a step or a wall: a box of this full size. */
export function block(position: Vec3, size: Vec3): EntityTemplate {
  const template = createEntity('Block', [
    { ...colliderType.create(), shape: { ...createColliderShape('box'), size } },
  ]);
  template.entity.transform.position = position;
  return template;
}

/** `block`'s sibling that touches nothing: a box of this full size, its Collider *Is sensor*. */
export function sensor(position: Vec3, size: Vec3): EntityTemplate {
  const template = createEntity('Sensor', [
    { ...colliderType.create(), shape: { ...createColliderShape('box'), size }, isSensor: true },
  ]);
  template.entity.transform.position = position;
  return template;
}

/** The template, each Collider it carries on this collision layer. */
export function onLayer(template: EntityTemplate, layerId: string): EntityTemplate {
  for (const component of template.components) {
    if (component.type === 'collider') component.layer = layerId;
  }
  return template;
}

/** The template's collider, so a test can set its shape or material before the rig is built. */
export function colliderOf(template: EntityTemplate): ColliderComponent {
  return componentOf(template, 'collider');
}

/**
 * The template's first component of this type: to set before the rig is
 * built, or to tune with a spread once it runs.
 */
export function componentOf<T extends ComponentType>(template: EntityTemplate, type: T): ComponentOfType<T> {
  const found = template.components.find((component): component is ComponentOfType<T> => component.type === type);
  if (!found) throw new Error(`"${template.entity.name}" has no ${type} component.`);
  return found;
}
