import type { EntityId } from '@three-studio/core';
import type { BuiltShape, ColliderComponent, RigidBodyComponent } from '@three-studio/physics/core';
import type { QuatLike, Vec3Like } from '@three-studio/runtime';
import { Quaternion, Vector3, type BufferGeometry, type Object3D } from 'three/webgpu';
import type { BodyHandle } from './PhysicsApi';
import { applyWorldTransform, worldPose, type ParentPose } from './pose';
import { SolverBody, type Solver, type SolverCollider } from './rapier';
import { isFiniteVec, unitQuat } from './values';

/**
 * What moves a body: the solver, its entity's transform, a character controller
 * that took it, or nothing at all.
 *
 * Exactly one per body, set when the world is built and changed only when a
 * character controller takes the body. Two at once — a behaviour writing an
 * entity while the world copied its body back over it — is what once left fly
 * mode unable to move at all.
 */
type Driver = 'solver' | 'transform' | 'controller' | 'none';

/** Who drives a body of each type, until a character controller takes it. */
const DRIVER_OF: Record<RigidBodyComponent['bodyType'], Driver> = {
  dynamic: 'solver',
  kinematicPosition: 'transform',
  fixed: 'none',
};

/** A pose on a body, in its frame. */
export interface Frame {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
}

/** A collider the world built, and what it was built from, which a patch builds it from again. */
export interface Built {
  readonly collider: SolverCollider;
  /** Its Collider as last applied, when built and by each patch since. */
  component: ColliderComponent;
  /** The shape it has, as it was last built on its body. */
  shape: BuiltShape;
  /**
   * What its entity drew when that shape was last read, a mesh collider's: none
   * while a model loads again, and whatever lands builds it again.
   */
  geometries: readonly BufferGeometry[];
  /** Its entity's world scale, fixed when it was built, as the place below is. */
  readonly scale: Vector3;
  /** Its entity's place on the body. */
  readonly frame: Frame;
}

/**
 * A body as the world keeps it: the solver's, its entity's object, its driver,
 * what it was made from, and the colliders riding it.
 */
export class Body extends SolverBody implements BodyHandle {
  /**
   * The object's local pose as the world last left it. Anything else there is
   * someone else's write.
   */
  private readonly written: Frame = { position: new Vector3(), quaternion: new Quaternion() };
  /** The body's world pose when the last tick began, where drawing between ticks starts. */
  private readonly previous: Frame = { position: new Vector3(), quaternion: new Quaternion() };
  /**
   * The body's world pose as the last tick left it, or as it was put since. Kept
   * while the solver or a character moves it: no other body is drawn.
   */
  private readonly current: Frame = { position: new Vector3(), quaternion: new Quaternion() };
  /**
   * `asleep` once a tick left it so, `drawn` once its object is where it sleeps:
   * from then on nothing of it is read or worked out until it wakes.
   */
  private rest: 'awake' | 'asleep' | 'drawn' = 'awake';
  private driver: Driver;
  /**
   * The colliders riding it, as the table of owners holds them: they join and
   * leave it as their carriers' components come and go, the body keeping its
   * handle, its pose and its velocities.
   */
  colliders: Built[] = [];

  /** Made at `at`, its object's world pose. */
  constructor(
    solver: Solver,
    /**
     * Its Rigid Body as last applied, when made and by each patch since; `null`
     * on level geometry, a collider with no Rigid Body above it.
     */
    public rigidbody: RigidBodyComponent | null,
    at: Frame,
    /** The entity it sits on, whose Rigid Body it is, or whose colliders are level geometry. */
    readonly entityId: EntityId,
    /**
     * The entity's container. The binder makes it once and keeps it while the
     * entity is in the document, which the body is not without.
     */
    readonly object: Object3D,
    /** How deep its entity is, 1 at the root: bodies are drawn shallowest first. */
    readonly depth: number,
  ) {
    super(solver, rigidbody, at.position, at.quaternion);
    // A collider with no rigid body is level geometry: static, and free.
    this.driver = DRIVER_OF[rigidbody?.bodyType ?? 'fixed'];
    this.beginHere();
    copyFrame(this.written, this.object);
  }

  /**
   * The one a character sweeps: the first collider of the body's own entity,
   * which `findComponent` returns and `PlayerController` measures its feet
   * from. `null` when the entity's colliders are all on its children, or it
   * has none.
   */
  get collider(): SolverCollider | null {
    for (const { collider } of this.colliders) if (collider.owner.entity.id === this.entityId) return collider;
    return null;
  }

  /** Whether a character controller drives it. */
  get isCharacter(): boolean {
    return this.driver === 'controller';
  }

  /**
   * A character controller's from now on: the world writes it to its entity, as
   * it writes every other body. Where its entity was moved in the same frame, it
   * is put there first.
   */
  becomeCharacter(): void {
    this.driver = 'controller';
    this.beginHere();
  }

  /**
   * Its Rigid Body's values at once, as the world would build it with them.
   *
   * The type sets its driver as the build does, but a character's stays its
   * controller's, and kinematic: its controller drives it, whatever its type
   * says. A new driver starts as if just built there: drawn between ticks from
   * where the body is, and its object's pose taken as the world's own write,
   * so the change reads as no script's.
   */
  tune(rigidbody: RigidBodyComponent): void {
    const driver = this.isCharacter ? this.driver : DRIVER_OF[rigidbody.bodyType];
    const wasSmooth = this.smooth;
    this.adjust(rigidbody, this.isCharacter);

    if (driver === this.driver) {
      this.rigidbody = rigidbody;
      // Not sweeping in from where it was last drawn at its tick.
      if (this.smooth && !wasSmooth) copyFrame(this.previous, this.current);
      return;
    }
    // Drawn once where it is, as the world stops drawing it. Its object was up
    // to a tick behind it, and a kinematic body following its object would be
    // pulled back that far, flinging what rests on it.
    if (this.driver === 'solver') this.draw(1);
    this.driver = driver;
    this.rigidbody = rigidbody;
    this.beginHere();
    copyFrame(this.written, this.object);
  }

  /**
   * Before each tick, once the behaviours' `fixedUpdate` has run.
   *
   * A kinematic body takes its object's world pose as its next target, so a
   * script or an animation moves it by moving its entity, and contacts carry
   * what rests on it. An object that stays still holds its body still.
   *
   * A body the solver or a character moves is put where its object is, if
   * someone wrote the object since the world did.
   *
   * A disabled body is left alone: whoever disabled it places its entity.
   */
  beforeTick(): void {
    if (this.driver === 'none' || !this.enabled) return;
    if (this.driver === 'transform') {
      worldPose(this.object, _worldPosition, _worldQuaternion, _worldScale);
      this.aim(_worldPosition, _worldQuaternion);
    } else if (this.moved()) this.jumpToObject();
    else if (this.rest === 'awake') copyFrame(this.previous, this.current);
  }

  /**
   * After each tick: the forces added for it dropped, and where it left the body
   * read, once for all that is drawn until the next.
   *
   * A read crosses into the solver, whose bindings make a typed array of it.
   * Read again as each tick began, a thousand boxes falling made 65 KB a frame
   * where they make 33; read at every frame, a thousand asleep made 180, and
   * make none.
   */
  afterTick(): void {
    this.dropForces();
    if (this.driver !== 'solver' && this.driver !== 'controller') return;
    // A character's body is read whatever the solver says of its sleep: its
    // controller moves it.
    const asleep = this.driver === 'solver' && this.asleep;
    if (asleep && this.rest !== 'awake') return;
    this.readPose(this.current.position, this.current.quaternion);
    // Drawn where it sleeps from this frame on: no tick will bring it closer.
    if (asleep) copyFrame(this.previous, this.current);
    this.rest = asleep ? 'asleep' : 'awake';
  }

  /**
   * After the frame's ticks: the pose of a body the solver or a character
   * moves, onto its object.
   *
   * `alpha` is how far the clock has run into the next tick. A smooth body is
   * drawn that far from where its last tick began towards where it ended, so it
   * moves on every frame whatever the display's rate, up to a tick behind its
   * body.
   *
   * Not a kinematic body's: it follows its entity, which is where its script
   * put it. Drawn at its body, the body nothing had moved was written over the
   * script's move every frame, and a moving platform never left its place. Nor
   * a disabled body's, since whoever disabled it places its entity.
   *
   * `under` as `applyWorldTransform` takes it, by whoever draws many.
   */
  draw(alpha: number, under?: ParentPose): void {
    if ((this.driver !== 'solver' && this.driver !== 'controller') || !this.enabled) return;
    // A frame with no tick still takes a write made in `onUpdate` or `onLateUpdate`.
    if (this.moved()) this.jumpToObject();
    // At the root its object is where the world left it; under another entity it
    // is placed again, that entity having perhaps moved.
    if (this.rest === 'drawn' && this.depth === 1) return;

    if (this.smooth && this.rest === 'awake') {
      // Into a scratch of its own. `slerpQuaternions(a, b, t)` copies `a` into
      // its target before it reads `b`, so one that is both would draw
      // `previous`: the aliasing that once drew every turning body unrotated.
      _drawnPosition.lerpVectors(this.previous.position, this.current.position, alpha);
      _drawnQuaternion.slerpQuaternions(this.previous.quaternion, this.current.quaternion, alpha);
      applyWorldTransform(this.object, _drawnPosition, _drawnQuaternion, under);
    } else {
      applyWorldTransform(this.object, this.current.position, this.current.quaternion, under);
    }
    copyFrame(this.written, this.object);
    if (this.rest === 'asleep') this.rest = 'drawn';
  }

  /**
   * Drawn between its last two ticks. The player's camera rides a character's
   * body, which always is.
   */
  private get smooth(): boolean {
    return this.isCharacter || (this.rigidbody?.interpolate ?? false);
  }

  /**
   * Whether someone wrote the object since the world did.
   *
   * Exact, on purpose. The world keeps what it put there, so the same numbers
   * stay until someone writes, and its own write never reads as a script's; a
   * tolerance would let a small write through as none. A write through
   * `rotation` reaches `quaternion`, which three keeps in step. `scale` is not
   * compared: a collider keeps the size it was built with.
   */
  private moved(): boolean {
    return (
      !this.object.position.equals(this.written.position) ||
      !this.object.quaternion.equals(this.written.quaternion)
    );
  }

  /**
   * The body put at its object's pose, rotation included, its velocities kept:
   * a respawn keeps the fall it had. On a character's body it also replaces the
   * move its controller made this tick, so the respawn wins over the step.
   */
  private jumpToObject(): void {
    worldPose(this.object, this.current.position, this.current.quaternion, _worldScale);
    this.put(this.current.position, this.current.quaternion);
    // From there, rather than drawn sweeping from where it was.
    copyFrame(this.previous, this.current);
    copyFrame(this.written, this.object);
  }

  /** Drawn from where the body stands now: it is new, or another moves it from here on. */
  private beginHere(): void {
    this.readPose(this.current.position, this.current.quaternion);
    copyFrame(this.previous, this.current);
    this.rest = 'awake';
  }

  /**
   * The body and its object put there together, whatever drives the body.
   *
   * The object too. A kinematic body follows it at the next tick, and left
   * where it was it pulled the body back, flinging what rested on it at the
   * speed of the pull. Its `previous`, `current` and `written` take the pose as
   * well, so the body is not drawn sweeping in from where it was, and the move
   * does not read as a script's write.
   *
   * Nothing at all once the body is gone: its entity may still stand, on a body
   * of another kind.
   */
  teleport(position: Readonly<Vec3Like>, rotation?: Readonly<QuatLike>): void {
    const turn = rotation ? unitQuat(rotation) : undefined;
    if (this.gone || turn === null || !isFiniteVec(position)) return;

    this.current.position.set(position.x, position.y, position.z);
    if (turn) this.current.quaternion.set(turn.x, turn.y, turn.z, turn.w);
    this.put(this.current.position, turn && this.current.quaternion);
    this.previous.position.copy(this.current.position);
    if (turn) this.previous.quaternion.copy(this.current.quaternion);
    applyWorldTransform(this.object, this.current.position, turn && this.current.quaternion);
    copyFrame(this.written, this.object);
  }
}

function copyFrame(to: Frame, from: Frame): void {
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
}

const _worldPosition = new Vector3();
const _worldQuaternion = new Quaternion();
const _worldScale = new Vector3();
const _drawnPosition = new Vector3();
const _drawnQuaternion = new Quaternion();
