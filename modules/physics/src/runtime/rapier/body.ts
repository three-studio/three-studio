import type { RigidBodyComponent } from '@three-studio/physics/core';
import type { QuatLike, Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three/webgpu';
import type { BodyHandle } from '../PhysicsApi';
import { IDENTITY, ZERO, isFiniteVec } from '../values';
import { SolverCollider } from './collider';
import { RapierWorld } from './world';

/**
 * A body the solver holds: what a behaviour reads and writes of it, and what
 * the world does with it at each tick.
 *
 * Its handle may outlive it: a script keeps an enemy's, and the enemy dies.
 * Rapier is never asked of a body it took back, which threw `unreachable`, and
 * then every call into that world threw too, its step and its `free` included.
 * Gone, removed or with its world freed, a body reads as `this.body` does with
 * none — at the origin, unturned, still, weighing nothing, disabled —, and what
 * is written to it goes nowhere, without a word.
 */
export class SolverBody implements Omit<BodyHandle, 'teleport'> {
  /** `null` once it is gone. */
  #body: RAPIER.RigidBody | null;
  /** A force or a torque was added since the last tick, for `dropForces` to drop. */
  #pushed = false;
  /**
   * Its world pose when it was made: what a joint's frames on it are measured
   * from, when the joint is built and each time it is built again.
   */
  readonly built: { readonly position: Vector3; readonly quaternion: Quaternion };

  /**
   * Of its Rigid Body's kind, at this world pose; fixed with none, which is level
   * geometry. The rotation is a unit: Rapier normalises nothing it is given, and
   * one 0.933 long stretched every offset it turned by its square, a ball held
   * at 2.82 m instead of 3.
   */
  constructor(
    world: RapierWorld,
    rigidbody: RigidBodyComponent | null,
    position: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
  ) {
    const body = RapierWorld.rapierOf(world).createRigidBody(
      describeBody(rigidbody)
        .setTranslation(position.x, position.y, position.z)
        .setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w }),
    );
    // By which the world finds it again among Rapier's, to let every one go
    // when it is freed. Asking the world at each read whether it still ran cost
    // a third more for a thousand bodies asleep.
    body.userData = this;
    this.#body = body;
    this.built = {
      position: new Vector3().copy(body.translation()),
      quaternion: new Quaternion().copy(body.rotation()),
    };
  }

  /** Rapier's own, for this folder's classes alone; `null` once it is gone. */
  static rapierOf(body: SolverBody): RAPIER.RigidBody | null {
    return body.#body;
  }

  /** Gone from here on: said by who takes it out of Rapier's world, or frees that world. */
  static letGo(body: SolverBody): void {
    body.#body = null;
  }

  /** Whether the solver took it back. */
  protected get gone(): boolean {
    return this.#body === null;
  }

  // Rapier hands back a fresh object on every read, which is the copy the API
  // promises. It keeps whatever it is handed, too, so each write is checked
  // first: measured in 0.20, a NaN `setTranslation` left the body at NaN for
  // good, a NaN impulse read back as a NaN velocity, and an infinite velocity
  // left a NaN one.
  get position(): Readonly<Vec3Like> {
    return this.#body?.translation() ?? ZERO;
  }

  get rotation(): Readonly<QuatLike> {
    return this.#body?.rotation() ?? IDENTITY;
  }

  get enabled(): boolean {
    return this.#body?.isEnabled() ?? false;
  }

  /** Rapier disables the body's colliders with it, which is what holds it out of the world. */
  set enabled(enabled: boolean) {
    this.#body?.setEnabled(enabled);
  }

  get mass(): number {
    return this.#body?.mass() ?? 0;
  }

  get linearVelocity(): Readonly<Vec3Like> {
    return this.#body?.linvel() ?? ZERO;
  }

  set linearVelocity(velocity: Readonly<Vec3Like>) {
    if (isFiniteVec(velocity)) this.#body?.setLinvel(velocity, true);
  }

  get angularVelocity(): Readonly<Vec3Like> {
    return this.#body?.angvel() ?? ZERO;
  }

  set angularVelocity(velocity: Readonly<Vec3Like>) {
    if (isFiniteVec(velocity)) this.#body?.setAngvel(velocity, true);
  }

  addForce(force: Readonly<Vec3Like>, at?: Readonly<Vec3Like>): void {
    if (!isFiniteVec(force) || (at && !isFiniteVec(at))) return;
    if (at) this.#body?.addForceAtPoint(force, at, true);
    else this.#body?.addForce(force, true);
    this.#pushed = true;
  }

  applyImpulse(impulse: Readonly<Vec3Like>, at?: Readonly<Vec3Like>): void {
    if (!isFiniteVec(impulse) || (at && !isFiniteVec(at))) return;
    if (at) this.#body?.applyImpulseAtPoint(impulse, at, true);
    else this.#body?.applyImpulse(impulse, true);
  }

  addTorque(torque: Readonly<Vec3Like>): void {
    if (!isFiniteVec(torque)) return;
    this.#body?.addTorque(torque, true);
    this.#pushed = true;
  }

  applyTorqueImpulse(impulse: Readonly<Vec3Like>): void {
    if (isFiniteVec(impulse)) this.#body?.applyTorqueImpulse(impulse, true);
  }

  /**
   * After each tick: the forces and torques added for it, dropped.
   *
   * Rapier keeps a force until it is reset, where Unity's and Godot's last one
   * tick. A force added in every `fixedUpdate`, as every engine's docs teach,
   * grew by one more push each tick, and 10 N added once was still pushing a
   * second later. Torques too: a force at a point adds one.
   */
  dropForces(): void {
    if (!this.#pushed) return;
    this.#body?.resetForces(false);
    this.#body?.resetTorques(false);
    this.#pushed = false;
  }

  /**
   * Given its Rigid Body's mass, shared out among its colliders.
   *
   * At one density over the solid ones, so its centre of mass is their volumes'
   * centroid and its inertia a uniform solid's, as Unity computes them. A sensor
   * weighs nothing: it is a zone, not matter, and one reaching out to a side,
   * weighed as Rapier weighs it, tipped its body over. PhysX leaves trigger shapes
   * out of a body's mass too.
   *
   * With no solid volume to share it — no collider, sensors alone, a flat hull —
   * the body takes the mass whole: Rapier lets a dynamic body nothing weighs
   * ignore gravity, and a Rigid Body with no collider hung where it was built.
   * Only then, because Rapier spreads a body's own mass over every shape on it,
   * sensors included.
   *
   * A rounded shape weighs by its core, as Rapier measures its volume; the total
   * stays exact.
   */
  weigh(colliders: readonly SolverCollider[], mass: number): void {
    const body = this.#body;
    if (!body) return;
    const weighed = colliders.map((collider) => SolverCollider.rapierOf(collider));
    const solid = weighed.filter((collider) => !collider.isSensor());
    const volume = solid.reduce((sum, collider) => sum + collider.volume(), 0);
    const shared = volume > 0;
    for (const collider of weighed) {
      collider.setDensity(shared && !collider.isSensor() ? mass / volume : 0);
    }
    // Set either way: a body weighed again once tuned, whose sensors had carried
    // its mass whole, would carry it on top of its colliders' share.
    body.setAdditionalMass(shared ? 0 : mass, true);
    // A density set on a built collider reaches its body at the next step, and
    // `mass` read before it gave the old one.
    body.recomputeMassPropertiesFromColliders();
  }

  /**
   * Woken, when the solver moves it. A setter's own wake did not keep a sleeping
   * ball awake: its gravity reversed, it read awake, fell asleep again at the
   * next step and never moved. `wakeUp()` did.
   */
  wake(): void {
    const body = this.#body;
    if (body?.isDynamic()) body.wakeUp();
  }

  /** Whether it sleeps: what the solver says of a body it no longer moves. */
  protected get asleep(): boolean {
    return this.#body?.isSleeping() ?? true;
  }

  /**
   * Its pose, into the caller's own, where Rapier makes a new object of each for
   * every other read. It still makes a typed array each time, in its bindings: a
   * thousand boxes, read four times a frame, made 180 KB.
   */
  protected readPose(position: Vector3, quaternion: Quaternion): void {
    this.#body?.translation(position);
    this.#body?.rotation(quaternion);
  }

  /** Put there at once, woken, its velocities kept. Without a rotation it is moved and not turned. */
  protected put(position: Readonly<Vec3Like>, rotation?: Readonly<QuatLike>): void {
    this.#body?.setTranslation(position, true);
    if (rotation) this.#body?.setRotation(rotation, true);
  }

  /**
   * A kinematic body's target for the next step, whose travel there gives it its
   * speed. `setNextKinematic*` is no impulse: a second one before the step
   * replaces the first.
   */
  protected aim(position: Readonly<Vec3Like>, rotation: Readonly<QuatLike>): void {
    this.#body?.setNextKinematicTranslation(position);
    this.#body?.setNextKinematicRotation(rotation);
  }

  /**
   * Its Rigid Body's values at once, from the desc it would be built with: its
   * type, its dampings, its gravity scale, its continuous detection and the axes
   * it leaves free. `keepType` leaves it of the kind it is.
   */
  protected adjust(rigidbody: RigidBodyComponent, keepType: boolean): void {
    const body = this.#body;
    if (!body) return;
    const desc = describeBody(rigidbody);
    if (!keepType && body.bodyType() !== desc.status) body.setBodyType(desc.status, true);
    body.setLinearDamping(desc.linearDamping);
    body.setAngularDamping(desc.angularDamping);
    body.setGravityScale(desc.gravityScale, true);
    body.enableCcd(desc.ccdEnabled);
    body.setEnabledTranslations(
      desc.translationsEnabledX,
      desc.translationsEnabledY,
      desc.translationsEnabledZ,
      true,
    );
    body.setEnabledRotations(desc.rotationsEnabledX, desc.rotationsEnabledY, desc.rotationsEnabledZ, true);
    // Held still along what it locks, as a body built locked is. Rapier only
    // stops the solver changing a locked axis's speed: a ball locked in its
    // fall went on falling at the speed it had, 4.9 m in the next second.
    if (!body.isDynamic()) return;
    const v = body.linvel();
    const w = body.angvel();
    body.setLinvel(
      {
        x: desc.translationsEnabledX ? v.x : 0,
        y: desc.translationsEnabledY ? v.y : 0,
        z: desc.translationsEnabledZ ? v.z : 0,
      },
      true,
    );
    body.setAngvel(
      { x: desc.rotationsEnabledX ? w.x : 0, y: desc.rotationsEnabledY ? w.y : 0, z: desc.rotationsEnabledZ ? w.z : 0 },
      true,
    );
  }
}

/** Each body type as Rapier names it. */
const BODY_TYPES: Record<RigidBodyComponent['bodyType'], RAPIER.RigidBodyType> = {
  dynamic: RAPIER.RigidBodyType.Dynamic,
  kinematicPosition: RAPIER.RigidBodyType.KinematicPositionBased,
  fixed: RAPIER.RigidBodyType.Fixed,
};

/**
 * A body as its Rigid Body describes it, on one desc that the build places and
 * a tune reads: its type, its dampings, its gravity scale, its continuous
 * detection and the axes it leaves free. Level geometry, with no Rigid Body,
 * is fixed.
 */
function describeBody(rigidbody: RigidBodyComponent | null): RAPIER.RigidBodyDesc {
  if (!rigidbody) return RAPIER.RigidBodyDesc.fixed();
  const desc = new RAPIER.RigidBodyDesc(BODY_TYPES[rigidbody.bodyType])
    .setLinearDamping(rigidbody.linearDamping)
    .setAngularDamping(rigidbody.angularDamping)
    .setGravityScale(rigidbody.gravityScale)
    .setCcdEnabled(rigidbody.ccd);
  // The solver's alone, as the Inspector shows them: a kinematic body never
  // takes a lock hidden since it stopped being dynamic. Rapier names the axes
  // left free, where the document names those locked.
  if (rigidbody.bodyType === 'dynamic') {
    const { lockPosition: position, lockRotation: rotation } = rigidbody;
    desc.enabledTranslations(!position.x, !position.y, !position.z);
    desc.enabledRotations(!rotation.x, !rotation.y, !rotation.z);
  }
  return desc;
}
