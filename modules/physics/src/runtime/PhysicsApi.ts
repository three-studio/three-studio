/*
 * Physics as a behaviour sees it.
 *
 * Types only, importing none but the runtime's vectors and the entity a
 * collision or a query names: a behaviour, another module's included, names
 * physics through this file without reaching the solver or the world that holds
 * it. One folder of this part knows the engine underneath, so changing engines
 * one day rewrites it and nothing else.
 *
 * Plain values cross it, and what comes out is a copy: writing
 * `body.position.x = 3` would move nothing, so the types refuse it.
 */

import type { Entity, QuatLike, Vec3Like } from '@three-studio/runtime';

/**
 * Physics as a behaviour may touch it, reached by `physicsOf(world)`.
 *
 * No fixed step here: a behaviour is handed the tick as `fixedUpdate`'s
 * argument, and a host reads `World.fixedStep`.
 */
export interface PhysicsApi {
  /** The project's gravity, in m/s². */
  readonly gravity: Readonly<Vec3Like>;
  /** The project's collision layers, in Project Settings' order, Default first: a query names theirs by id. */
  readonly layers: readonly Readonly<{ id: string; name: string }>[];
  /** The entity's body, or `null` when it carries none. */
  body(entityId: string): BodyHandle | null;
  /**
   * The Joint on that entity, the one that carries it as the Inspector shows
   * it, or `null` when it carries none or its joint holds nothing.
   */
  joint(entityId: string): JointHandle | null;
  /**
   * A character controller for the entity, built with the caller's settings.
   *
   * It takes the entity's body: from then on only `move` moves it, and the
   * world writes it to the entity after each step. It sweeps the entity's own
   * first collider; whatever else rides the body follows it. `null` when the
   * entity has no body, no collider of its own, or a controller already: a body
   * has one driver.
   */
  createCharacterController(entityId: string, settings: CharacterSettings): CharacterController | null;
  /**
   * The nearest Collider along a ray, within `maxDistance` metres, or `null`.
   * `direction` need not be unit.
   *
   * A query sees the world as the last physics tick left it, from the moment
   * the world is built: a body moved since — by a script, a teleport, its
   * controller — is found where it was, and an entity destroyed since is
   * passed through. A ray or a cast passes out of whatever it starts inside or
   * touching. A shape is measured as a Collider is. A
   * point, a measure or a distance that is not a number, a direction of zero
   * or a rotation of zero finds nothing.
   */
  raycast(
    origin: Readonly<Vec3Like>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null;
  /** A ball of `radius`, swept from `origin`, its centre: the nearest Collider it meets. As `raycast`. */
  sphereCast(
    origin: Readonly<Vec3Like>,
    radius: number,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null;
  /** A box of full `size`, turned by `rotation`, swept from `origin`, its centre. As `raycast`. */
  boxCast(
    origin: Readonly<Vec3Like>,
    size: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null;
  /**
   * A capsule of `radius`, `height` from end to end along its own y, turned by
   * `rotation`, swept from `origin`, its centre. As `raycast`.
   */
  capsuleCast(
    origin: Readonly<Vec3Like>,
    radius: number,
    height: number,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null;
  /** The entities whose Colliders are in the ball or touch it, each once, in no particular order. */
  overlapSphere(center: Readonly<Vec3Like>, radius: number, options?: QueryOptions): readonly Entity[];
  /** The same, for a box of full `size`, turned by `rotation` when one is given. */
  overlapBox(
    center: Readonly<Vec3Like>,
    size: Readonly<Vec3Like>,
    rotation?: Readonly<QuatLike>,
    options?: QueryOptions,
  ): readonly Entity[];
}

/** What a query sees. Left out, it sees every layer and no sensor. */
export interface QueryFilter {
  /**
   * Ids of the collision layers it sees, from `PhysicsApi.layers`. A Collider
   * is seen by its own layer, whatever the matrix says. An id the project does
   * not have sees nothing.
   */
  readonly layers?: readonly string[];
  /** Sensors too. Left out, a query sees solid colliders only: a ray passes through a trigger zone. */
  readonly sensors?: boolean;
}

/** A behaviour's filter: what it sees, and the body it leaves out. */
export interface QueryOptions extends QueryFilter {
  /**
   * The entity whose body is left out, every collider of it: the body on that
   * entity exactly, as `body` reads an id. The caller's own, usually.
   */
  readonly exclude?: string;
}

/** What a ray or a cast met first, in world space. */
export interface RaycastHit {
  /**
   * The entity whose Collider it met. A script's `this.physics.body(entity)`
   * is the body it moves with; a behaviour's `physics.body` is exact, so a
   * behaviour reads `bodyOf(scene, entity.id) ?? entity.id` first.
   */
  readonly entity: Entity;
  /** Where, on that Collider's surface. */
  readonly point: Readonly<Vec3Like>;
  /** Unit, out of that surface. */
  readonly normal: Readonly<Vec3Like>;
  /** How far it travelled to get there, in metres: from the ray's origin, or from where the shape's centre started. */
  readonly distance: number;
}

/**
 * A collision that has just begun, as one side hears it: whom it met, where,
 * which way it was pushed, and how hard. In world space: metres and
 * newton-seconds.
 */
export interface Collision {
  /**
   * The entity whose Collider touched this side's, not `alive` when a hook
   * destroyed it since. A script's `this.physics.body(other)` is the body it
   * moves with; a behaviour's `physics.body` is exact, so a behaviour reads
   * `bodyOf(scene, other.id) ?? other.id` first.
   */
  readonly other: Entity;
  /** Where they touch: the middle of their contact points. A box landing flat touches at its face's centre. */
  readonly point: Readonly<Vec3Like>;
  /** Unit: the way this side was pushed, away from the other. A ball landing on the ground hears up; the ground, down. */
  readonly normal: Readonly<Vec3Like>;
  /**
   * How hard they met: the impulse that held them apart in the tick they
   * touched, at least m·v for a body of mass m stopped from speed v.
   */
  readonly impulse: number;
}

/**
 * What one side of a pair hears after the tick it happened in, published on
 * physics' collision channel to the entity of that side's collider, then to
 * its body's when that is another: a cart hears its wheels. Named after the
 * hook that hears it.
 */
export type Touch =
  | { readonly kind: 'collisionEnter'; readonly collision: Collision }
  | { readonly kind: 'collisionExit' | 'triggerEnter' | 'triggerExit'; readonly other: Entity };

/**
 * A body in the world, in world space: metres, seconds, kilograms, radians.
 *
 * A vector or a rotation holding a NaN or an infinity is ignored, and the rest
 * of the call with it: the solver keeps whatever it is handed, and one bad
 * division in a script would otherwise leave the body nowhere for good. A
 * rotation is made unit length.
 *
 * Kept once its body is gone — its entity destroyed, its Rigid Body deleted,
 * Play stopped —, it reads as nothing: at the origin, unturned, still, weighing
 * nothing, disabled. What is written to it then does nothing.
 */
export interface BodyHandle {
  /** Where the solver holds the body, in world space, as of the last step. */
  readonly position: Readonly<Vec3Like>;
  /** How the solver has the body turned, as of the last step. */
  readonly rotation: Readonly<QuatLike>;
  /**
   * `false` holds the body out of the world: it touches nothing and nothing
   * touches it. The world also stops writing it to its entity, so whoever
   * disabled the body places the entity. Enabled again, the body is put where
   * its entity then is, unless it is fixed.
   *
   * Its joints hold nothing meanwhile, and one enabled again away from what it
   * is joined to snaps the two together: 3 m apart, at 20 m/s.
   */
  enabled: boolean;
  /**
   * What the body weighs, in kilograms: its Rigid Body's Mass, shared by its
   * colliders. Only a dynamic body's is felt.
   */
  readonly mass: number;
  /**
   * In metres per second. Written, it is set on a Dynamic body. Any other is
   * moved by what drives it, and reads the speed that gives it: a Kinematic
   * body its transform's, a character its controller's.
   */
  linearVelocity: Readonly<Vec3Like>;
  /** In radians per second, about the world's axes. As `linearVelocity`. */
  angularVelocity: Readonly<Vec3Like>;
  /**
   * Pushes a Dynamic body, in newtons, through the next tick only: added in
   * every `fixedUpdate`, it pushes steadily. At a world point `at`, it turns
   * the body too.
   *
   * Added in `update`, it waits for the frame's first tick, and a frame with
   * none leaves it to add to the next frame's.
   */
  addForce(force: Readonly<Vec3Like>, at?: Readonly<Vec3Like>): void;
  /**
   * A kick: changes a Dynamic body's velocity at once, by `impulse / mass`,
   * in newton-seconds. At a world point `at`, it turns the body too.
   */
  applyImpulse(impulse: Readonly<Vec3Like>, at?: Readonly<Vec3Like>): void;
  /** Turns a Dynamic body, in newton-metres about the world's axes, through the next tick only. */
  addTorque(torque: Readonly<Vec3Like>): void;
  /** Changes a Dynamic body's spin at once, in newton-metre-seconds. */
  applyTorqueImpulse(impulse: Readonly<Vec3Like>): void;
  /**
   * Puts the body and its entity there at once, whatever drives it, keeping
   * its velocities. Without a rotation, it is moved and not turned. A
   * Kinematic body stays where it is put; a Fixed one takes its colliders with
   * it.
   *
   * A body a joint holds is pulled back by it, 3 m in five ticks: teleport
   * what it is joined to as well.
   */
  teleport(position: Readonly<Vec3Like>, rotation?: Readonly<QuatLike>): void;
}

/** A joint, as of the last step. Kept once the joint is gone, it reads 0, and what is written to it does nothing. */
export interface JointHandle {
  /**
   * How far it has moved since it was built: a hinge's angle in radians,
   * right-handed about its axis, between −π and π; a slider's offset in metres
   * along its axis. A Fixed or Spring joint reads 0.
   */
  readonly position: number;
  /**
   * Whether its motor drives it. A Fixed or Spring joint has none: it reads
   * false, at no speed and no force, and a write does nothing.
   */
  motorEnabled: boolean;
  /** Radians per second for a hinge, metres per second for a slider. A write that is not a number is ignored. */
  motorSpeed: number;
  /** The most its motor pushes with: newton-metres for a hinge, newtons for a slider. Below 0 is ignored. */
  motorMaxForce: number;
}

export interface CharacterController {
  /**
   * Moves the character by up to `translation` this tick, sliding along what
   * it meets, and turns its body to `rotation`.
   *
   * Call it from `fixedUpdate`, once per tick: the result is the body's target
   * for the next step, and a second call before that step replaces the first.
   * A translation that is not a number moves nothing, and a rotation with no
   * direction keeps the body's turn. Nor does it move, or stand on anything,
   * while its body has no Collider of its own, or once that body is gone.
   *
   * @param into Where the part allowed is written, for a caller moving it every
   *   tick that keeps one; a new object when left out.
   * @returns the part of `translation` the world allowed: `into` when given.
   */
  move(translation: Readonly<Vec3Like>, rotation: Readonly<QuatLike>, into?: Vec3Like): Readonly<Vec3Like>;
  /** Whether the character stood on something after the last move, and was not leaving it. */
  readonly grounded: boolean;
}

/** How a character meets the world. Every number is the caller's: the world holds none. */
export interface CharacterSettings {
  /** The gap kept between the character and what it touches, in metres. Small, never zero. */
  readonly offset: number;
  /** The steepest slope it walks up, in radians. */
  readonly maxSlope: number;
  /** The highest step it walks onto, in metres. */
  readonly stepHeight: number;
  /** How much free floor a step needs on top for the character to take it, in metres. */
  readonly stepWidth: number;
  /** How far below its feet the ground still holds it while it is not rising, in metres. */
  readonly snapToGround: number;
}
