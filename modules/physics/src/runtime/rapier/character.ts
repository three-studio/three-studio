import type { QuatLike, Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';
import type { CharacterController, CharacterSettings } from '../PhysicsApi';
import { isFiniteVec, writeUnitQuat } from '../values';
import { SolverBody } from './body';
import { SolverCollider } from './collider';
import { RapierWorld } from './world';

/** A body a character may move: it says which of its colliders is swept, or that it has none now. */
export interface CharacterBody extends SolverBody {
  readonly collider: SolverCollider | null;
}

/**
 * A kinematic character, moved by Rapier's character controller.
 *
 * A tool the world lends a behaviour. The gameplay numbers — how steep, how
 * high a step, how far the ground holds — are the caller's settings; what lives
 * here is how Rapier's controller behaves, which is true for any character.
 * Four of those behaviours cost the player dearly before anyone knew of them —
 * two its jump's height, one every kinematic floor and one every trigger zone —
 * and they are handled below, once, for every character.
 *
 * It sweeps the collider its body has at each move. With none — its Collider
 * deleted during Play, or its body gone —, it moves nothing and stands on
 * nothing: handed the one it was made with, Rapier threw `unreachable`, and
 * every frame after that threw too.
 */
export class SolverCharacter implements CharacterController {
  grounded = false;
  readonly #world: RAPIER.World;
  readonly #controller: RAPIER.KinematicCharacterController;
  readonly #body: CharacterBody;
  readonly #settings: CharacterSettings;
  /**
   * Read from Rapier and handed to it, every tick: kept, where a new object
   * each time made garbage at the tick's rate. The collision is Rapier's own,
   * kept from its first answer.
   */
  readonly #position = { x: 0, y: 0, z: 0 };
  readonly #target = { x: 0, y: 0, z: 0 };
  readonly #turn = { x: 0, y: 0, z: 0, w: 1 };
  readonly #along = { x: 0, y: 0, z: 0 };
  readonly #rest = { x: 0, y: 0, z: 0 };
  #collision: RAPIER.CharacterCollision | null = null;

  constructor(world: RapierWorld, body: CharacterBody, settings: CharacterSettings) {
    this.#world = RapierWorld.rapierOf(world);
    this.#body = body;
    this.#settings = settings;
    // Kinematic whatever its component says, so the character is its only
    // driver. Add Component makes kinematic only the body it brings itself, and
    // a Rigid Body added before the Player Controller stayed Dynamic: the solver
    // drove it, the character's targets moved nothing, and the player stood still.
    SolverBody.rapierOf(body)?.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const controller = this.#world.createCharacterController(settings.offset);
    this.#controller = controller;
    // Without autostep a character catches on every kerb and stair edge. The
    // `true` is the tool's, not a setting: a character steps onto a dynamic
    // body as onto anything else.
    controller.enableAutostep(settings.stepHeight, settings.stepWidth, true);
    controller.setMaxSlopeClimbAngle(settings.maxSlope);
    // Without snap-to-ground, walking down a slope becomes a series of hops.
    controller.enableSnapToGround(settings.snapToGround);
    // A character pushes the dynamic bodies it walks into, a ball rolling away
    // from the player's feet; without this it stops against them as against a wall.
    controller.setApplyImpulsesToDynamicBodies(true);
  }

  /** Its controller given back, for whoever takes its body out: Rapier keeps one until it is told. */
  free(): void {
    this.#world.removeCharacterController(this.#controller);
  }

  move(translation: Readonly<Vec3Like>, rotation: Readonly<QuatLike>, into?: Vec3Like): Readonly<Vec3Like> {
    const body = SolverBody.rapierOf(this.#body);
    const swept = body && this.#body.collider;
    if (!swept) this.grounded = false;
    // An infinite move handed Rapier's controller a target that is not a
    // number, and the character never moved again.
    if (!swept || !isFiniteVec(translation)) {
      const none = into ?? { x: 0, y: 0, z: 0 };
      none.x = 0;
      none.y = 0;
      none.z = 0;
      return none;
    }
    const collider = SolverCollider.rapierOf(swept);

    // Snap-to-ground is what stops a character hopping down slopes, but it also
    // drags it straight back to the floor the instant it leaves, which turns a
    // jump into a stutter a few centimetres high. It has to be off while rising.
    if (translation.y > 0) this.#controller.disableSnapToGround();
    else this.#controller.enableSnapToGround(this.#settings.snapToGround);

    this.#sweep(collider, translation);

    // `&& translation.y <= 0`, and without it a jump is five centimetres high.
    // Rapier answers `computedGrounded()` from the contact it found while
    // solving, so on the tick a jump leaves the floor — still touching it when
    // the solve begins — it comes back true although the move went up. The
    // player then read "grounded" on the next tick, overwrote its jump with the
    // velocity it stands with, and the snap pulled it back down. Measured: a
    // 1.2 m jump reached 0.0497 m, one tick of its initial velocity. A rising
    // move is leaving the floor, which is what `grounded` is asked; landing
    // still reads true, the descent being under way long before the contact.
    this.grounded = this.#controller.computedGrounded() && translation.y <= 0;

    // Into the caller's, or a fresh object, which is the copy the API promises.
    const movement = this.#controller.computedMovement(into);
    this.#finishAlongTheFloor(collider, movement);

    const current = body.translation(this.#position);
    const target = this.#target;
    target.x = current.x + movement.x;
    target.y = current.y + movement.y;
    target.z = current.z + movement.z;
    body.setNextKinematicTranslation(target);
    // A rotation with no direction keeps the turn the body has.
    if (writeUnitQuat(this.#turn, rotation)) body.setNextKinematicRotation(this.#turn);
    return movement;
  }

  /**
   * Adds to `movement` the part of the move the floor itself stopped.
   *
   * A character rests a hair inside its offset, so a sweep along the floor
   * starts touching it. Rapier lifts such a sweep by a nudge along the floor's
   * normal, and on a kinematic body its moving-platform friction then sets the
   * movement's normal part back to the platform's own: the nudge is gone, a
   * sweep whose normal leans the slightest bit against it is stopped at once,
   * and after twenty of those the controller gives up. Measured in Rapier 0.20
   * and 0.21: on a kinematic floor at rest a player walked 0.4 m of the 9 it
   * walked on a fixed one, and a platform moved at 2 m/s left it a quarter of
   * its travel behind.
   *
   * What the floor stopped is swept again from the nudge Rapier meant to give,
   * and the nudge is then taken back. Kept, it left the next tick's snap to
   * ground starting on the very edge of the offset, and that snap once sank the
   * player 14 cm into its platform.
   */
  #finishAlongTheFloor(collider: RAPIER.Collider, movement: Vec3Like): void {
    const count = this.#controller.numComputedCollisions();
    const last = count > 0 ? this.#controller.computedCollision(count - 1, this.#collision ?? undefined) : null;
    if (last !== null) this.#collision = last;
    // Stopped at once by a face it can stand on, not by a wall or a steep slope…
    if (!last || last.toi > 1e-6 || last.normal1.y < Math.cos(this.#settings.maxSlope)) return;
    // …and moved along nothing after that stop.
    const applied = last.translationDeltaApplied;
    if (Math.abs(movement.x - applied.x) + Math.abs(movement.z - applied.z) > 1e-6) return;

    const { x, y, z } = last.translationDeltaRemaining;
    const n = last.normal1;
    const across = x * n.x + y * n.y + z * n.z;
    const along = this.#along;
    along.x = x - n.x * across;
    along.y = y - n.y * across;
    along.z = z - n.z * across;
    // Squared, against the square of the bound: `Math.hypot` makes an array of
    // its arguments on every call, and this runs every tick a character stands.
    if (along.x * along.x + along.y * along.y + along.z * along.z < 1e-10) return;

    along.x += n.x * FLOOR_NUDGE;
    along.y += n.y * FLOOR_NUDGE;
    along.z += n.z * FLOOR_NUDGE;
    this.#sweep(collider, along);
    const rest = this.#controller.computedMovement(this.#rest);
    movement.x += rest.x - n.x * FLOOR_NUDGE;
    movement.y += rest.y - n.y * FLOOR_NUDGE;
    movement.z += rest.z - n.z * FLOOR_NUDGE;
  }

  /**
   * Rapier's sweep of the character's collider, sensors and the layers its own
   * passes through left out.
   *
   * Its controller sweeps a sensor as it sweeps a wall: the player stopped dead
   * at a trigger zone's face, its radius and offset short of it, and could never
   * set one off. A sensor is a zone, not matter, as it weighs nothing.
   *
   * It sweeps every collider whatever its groups, too, unless handed the
   * character's own: the player stopped at a wall its layer ignores. What it
   * does not sweep it does not push, so a ball on such a layer stays put. Read
   * on each sweep rather than kept, so nothing falls out of step with the
   * collider's.
   */
  #sweep(collider: RAPIER.Collider, translation: Readonly<Vec3Like>): void {
    this.#controller.computeColliderMovement(
      collider,
      translation,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      collider.collisionGroups(),
    );
  }
}

/**
 * How far above the floor a stopped move is swept again, in metres: enough for
 * the sweep to lean away from the floor by more than the stopped one leaned
 * into it, under a thousandth of a radian. At 10 m/s it leans away by 0.006.
 */
const FLOOR_NUDGE = 1e-3;
