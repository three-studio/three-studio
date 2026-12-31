import { assertDefined } from '@three-studio/core';
import type { JointComponent, JointLimits, JointMotion, JointMotor } from '@three-studio/physics/core';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three/webgpu';
import type { JointPose } from '../pose';
import { SolverBody } from './body';
import { RapierWorld } from './world';

/** The two bodies a joint holds: the other side, or the world's own, and its entity's. */
export interface SolverEnds {
  readonly other: SolverBody;
  readonly own: SolverBody;
}

/** A joint's pose in one body's frame, fixed from the build on. */
interface Frame {
  readonly anchor: Vector3;
  readonly rotation: Quaternion;
}

/** What a hinge or a slider leaves free, driven: its motor as last set is kept, since Rapier reads none back. */
interface Free {
  readonly kind: 'hinge' | 'slider';
  readonly joint: RAPIER.UnitImpulseJoint;
  readonly motor: JointMotor;
}

/** Rapier frees a hinge's turn about its frames' X, and a slider's slide along it. */
const X = Object.freeze({ x: 1, y: 0, z: 0 });

/**
 * How hard a motor holds its speed. At it, a motor reaches its speed within a
 * tick at 30, 60 and 120 Hz whatever the mass, as Unity's does, and its Max
 * Force alone limits it. It says how a motor behaves, not how a game plays.
 */
const MOTOR_FACTOR = 1e4;

/**
 * Two bodies the solver holds together, by frames that are one world pose, so
 * that it holds them where they were built.
 *
 * Body 1 is the other side, or the world; body 2 is the joint's own. What a
 * joint leaves free, and what its limits, its motor and `position` read, is
 * then the joint's own body against the other: a door against its frame.
 *
 * A frame on each body rather than Rapier's one axis for both: given in each
 * body's own space, a single axis between two bodies turned unlike wrenched
 * them into line at the first tick.
 *
 * Its motor alone changes once it is built. Rapier has setters for a joint's
 * limits and its contacts too, but none to switch limits off and none at all
 * for a spring: another is made instead.
 *
 * Gone — removed, or with one of its bodies or its world —, it reads 0, has no
 * motor, and takes nothing.
 */
export class SolverJoint {
  readonly #world: RAPIER.World;
  readonly #joint: RAPIER.ImpulseJoint;
  readonly #frame1: Frame;
  readonly #frame2: Frame;
  /** `null` for a Fixed or Spring joint, which has no motor and nothing to measure. */
  readonly #free: Free | null;
  #removed = false;

  constructor(world: RapierWorld, joint: JointComponent, readonly ends: SolverEnds, pose: JointPose) {
    const { motion } = joint;
    const other = assertDefined(SolverBody.rapierOf(ends.other), 'the body on a joint’s other side');
    const own = assertDefined(SolverBody.rapierOf(ends.own), 'the body of a joint’s own entity');
    const frame1 = frameOn(ends.other, pose);
    const frame2 = frameOn(ends.own, pose);
    this.#world = RapierWorld.rapierOf(world);
    this.#frame1 = frame1;
    this.#frame2 = frame2;
    const raw = this.#world.createImpulseJoint(jointData(motion, frame1, frame2), other, own, true);
    this.#joint = raw;
    // Rapier lets the two bodies of a joint collide: two boxes built into each
    // other and welded drifted apart for seconds, heard touching all along.
    raw.setContactsEnabled(joint.enableCollision);
    if ((motion.kind !== 'hinge' && motion.kind !== 'slider') || !(raw instanceof RAPIER.UnitImpulseJoint)) {
      this.#free = null;
      return;
    }

    raw.setLocalFrame1(frame1.anchor, frame1.rotation);
    raw.setLocalFrame2(frame2.anchor, frame2.rotation);
    limit(raw, motion.limits);
    this.#free = { kind: motion.kind, joint: raw, motor: { ...motion.motor } };
    drive(raw, this.#free.motor);
  }

  /** What is free of it while it holds. */
  get #driven(): Free | null {
    return this.#holds ? this.#free : null;
  }

  /** Rapier takes a body's joints with it, and a world's with the world, which lets every body go. */
  get #holds(): boolean {
    return (
      !this.#removed && SolverBody.rapierOf(this.ends.own) !== null && SolverBody.rapierOf(this.ends.other) !== null
    );
  }

  /** Taken out, both bodies woken. Before either body is: Rapier takes a body's joints with it. */
  remove(): void {
    if (this.#holds) this.#world.removeImpulseJoint(this.#joint, true);
    this.#removed = true;
  }

  /** Read from where the two bodies are, through the frames the joint was built with. */
  get position(): number {
    const free = this.#driven;
    if (!free) return 0;
    const { other, own } = this.ends;
    turnOf(other, _turn1);
    const turn1 = _turn1.multiply(this.#frame1.rotation);
    if (free.kind === 'hinge') {
      // The own frame's twist about X against the other's, the shorter way round.
      turnOf(own, _turn2);
      const turn2 = _turn2.multiply(this.#frame2.rotation);
      const relative = turn1.invert().multiply(turn2);
      const sign = relative.w < 0 ? -1 : 1;
      return 2 * Math.atan2(sign * relative.x, sign * relative.w);
    }
    // The own anchor's offset from the other's, along the other frame's X.
    const anchor1 = inWorld(this.#frame1.anchor, other, _anchor1);
    const anchor2 = inWorld(this.#frame2.anchor, own, _anchor2);
    return anchor2.sub(anchor1).dot(_axis.set(1, 0, 0).applyQuaternion(turn1));
  }

  /** Its motor as last set; `null` for a joint that has none. */
  get motor(): Readonly<JointMotor> | null {
    return this.#driven?.motor ?? null;
  }

  /** Its motor given these values, the others kept. */
  drive(change: Partial<JointMotor>): void {
    const free = this.#driven;
    if (!free) return;
    Object.assign(free.motor, change);
    drive(free.joint, free.motor);
  }
}

/** A body's turn, into the caller's own. */
function turnOf(body: SolverBody, target: Quaternion): void {
  SolverBody.rapierOf(body)?.rotation(target);
}

/** A point of a body's frame, in the world, from where the body is: its pose read into scratches. */
function inWorld(point: Vector3, body: SolverBody, target: Vector3): Vector3 {
  turnOf(body, _bodyTurn);
  SolverBody.rapierOf(body)?.translation(_bodyAt);
  return target.copy(point).applyQuaternion(_bodyTurn).add(_bodyAt);
}

const _turn1 = new Quaternion();
const _turn2 = new Quaternion();
const _bodyTurn = new Quaternion();
const _bodyAt = new Vector3();
const _anchor1 = new Vector3();
const _anchor2 = new Vector3();
const _axis = new Vector3();

function jointData(motion: JointMotion, frame1: Frame, frame2: Frame): RAPIER.JointData {
  switch (motion.kind) {
    case 'fixed':
      return RAPIER.JointData.fixed(frame1.anchor, frame1.rotation, frame2.anchor, frame2.rotation);
    // Their frames are set on the built joint: these take one axis for both.
    case 'hinge':
      return RAPIER.JointData.revolute(frame1.anchor, frame2.anchor, X);
    case 'slider':
      return RAPIER.JointData.prismatic(frame1.anchor, frame2.anchor, X);
    case 'spring':
      // Of length 0 between anchors that coincide: Unity's spring, pulling its
      // anchor back to where it was built. Rapier's is a distance spring, its
      // rotations free.
      return RAPIER.JointData.spring(
        0,
        Math.max(0, motion.stiffness),
        Math.max(0, motion.damping),
        frame1.anchor,
        frame2.anchor,
      );
  }
}

/**
 * The range, set on the built joint: Rapier's `intoRaw` passes a revolute's
 * limits nowhere. Measured from the pose the frames were built at, right-handed
 * about X.
 */
function limit(joint: RAPIER.UnitImpulseJoint, limits: JointLimits): void {
  if (limits.enabled) joint.setLimits(Math.min(limits.min, limits.max), Math.max(limits.min, limits.max));
}

/**
 * A motor driving its joint at its speed, pushing no harder than its force; or
 * none. None is no force at all: a speed and a factor of zero brake the joint
 * to a stop instead, and a wheel at 5 rad/s read 0 a second later.
 */
function drive(joint: RAPIER.UnitImpulseJoint, motor: JointMotor): void {
  if (!motor.enabled) {
    joint.setMotorMaxForce(0);
    return;
  }
  joint.configureMotorVelocity(motor.speed, MOTOR_FACTOR);
  joint.setMotorMaxForce(Math.max(0, motor.maxForce));
}

/**
 * The pose in a body's own frame, from where the body was made:
 * q⁻¹ · (p − p_body) and q⁻¹ · q_pose. Where it was made and not where it is:
 * a joint built again during Play is held as placed when its ends were made.
 */
function frameOn({ built }: SolverBody, pose: JointPose): Frame {
  const unturn = built.quaternion.clone().invert();
  const anchor = pose.position.clone().sub(built.position).applyQuaternion(unturn);
  return { anchor, rotation: unturn.multiply(pose.quaternion) };
}
