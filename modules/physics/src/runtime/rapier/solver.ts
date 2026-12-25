import { assertDefined } from '@three-studio/core';
import type { CollisionLayer, JointComponent } from '@three-studio/physics/core';
import type { QuatLike, Vec3Like } from '@three-studio/runtime';
import RAPIER from '@dimforge/rapier3d-compat';
import type { CharacterController, CharacterSettings, Collision } from '../PhysicsApi';
import type { JointPose } from '../pose';
import type { ColliderOwner, DebugLines, PhysicsEvent } from '../types';
import { SolverBody } from './body';
import { SolverCharacter, type CharacterBody } from './character';
import { SolverCollider, type ColliderBuild } from './collider';
import { SolverJoint, type SolverEnds } from './joint';
import { collisionGroups, layerBits } from './layers';
import { filterOf, type QueryHit, type QueryScope } from './queries';
import { describePrimitive, type PrimitiveShape } from './shapes';
import { RapierWorld } from './world';

/** What a solver runs by: a project's gravity and collision layers, and the seconds of a tick. */
export interface SolverSettings {
  readonly gravity: Readonly<Vec3Like>;
  readonly layers: readonly CollisionLayer[];
  readonly fixedStep: number;
}

/** What a solver holds, its own table of colliders and Rapier's four. */
export interface SolverStats {
  readonly colliders: number;
  readonly rapierBodies: number;
  readonly rapierColliders: number;
  readonly rapierJoints: number;
  readonly rapierControllers: number;
}

/**
 * One world of bodies, colliders, joints and characters, stepped a tick at a
 * time, saying what touched in it and what a ray or a shape meets.
 *
 * A body is made in it by `new SolverBody`, which `Body` extends; the rest it
 * makes. It names a collider by whose it is, and no handle of Rapier's leaves it.
 */
export class Solver extends RapierWorld {
  readonly #world = RapierWorld.rapierOf(this);
  readonly #fixedStep: number;
  /** Each layer's collision groups, by its id. */
  readonly #groupsOf: (layerId: string) => number;
  /** The bits of the layers a query asks for, by their ids. */
  readonly #bitsOf: (layerIds: readonly string[]) => number;
  /**
   * Each collider by Rapier's handle: an event names two handles, and a query
   * hands one back. Whatever makes a collider files it here, or nothing it
   * touches is ever heard.
   */
  readonly #held = new Map<number, SolverCollider>();
  /**
   * Colliders taken out since the last step, kept in the table until its events
   * are read: Rapier reports a removed collider's pairs as stopped at the next
   * step, and the other side hears it leave, as Godot's `body_exited` is heard
   * for a freed body.
   */
  readonly #leaving: number[] = [];
  /**
   * The pairs a sensor overlaps, by their two handles: heard leaving as they
   * were heard entering. A collider tuned to a sensor or back ends its pairs
   * under its new kind, and a contact's end then read as a trigger's.
   */
  readonly #triggers = new Set<string>();
  /** The characters made, each by the body it moves, which it goes with. */
  readonly #characters = new Map<SolverBody, SolverCharacter>();
  /** Drained before each step, so the events of a world nobody listens to cannot pile up. */
  readonly #events = new RAPIER.EventQueue(true);
  /** Rapier's queue, read whole into this before any pair is asked where it touches. */
  readonly #drained: { readonly first: number; readonly second: number; readonly started: boolean }[] = [];
  /** Rapier's callback for each event in its queue, made once rather than per tick. */
  readonly #onCollisionEvent = (first: number, second: number, started: boolean): void => {
    this.#drained.push({ first, second, started });
  };

  constructor({ gravity, layers, fixedStep }: SolverSettings) {
    super(gravity, fixedStep);
    this.#fixedStep = fixedStep;
    this.#groupsOf = collisionGroups(layers);
    this.#bitsOf = layerBits(layers);
  }

  createCollider(body: SolverBody, owner: ColliderOwner, build: ColliderBuild): SolverCollider {
    const carrying = assertDefined(SolverBody.rapierOf(body), 'the body a collider is built on');
    const collider = new SolverCollider(this.#world, carrying, owner, build, this.#groupsOf);
    this.#held.set(SolverCollider.rapierOf(collider).handle, collider);
    return collider;
  }

  createJoint(joint: JointComponent, ends: SolverEnds, pose: JointPose): SolverJoint {
    return new SolverJoint(this, joint, ends, pose);
  }

  createCharacter(body: CharacterBody, settings: CharacterSettings): CharacterController {
    const character = new SolverCharacter(this, body, settings);
    this.#characters.set(body, character);
    return character;
  }

  /**
   * These taken out for good, a body's character with it.
   *
   * Whatever rides or holds a body leaves before it does: its colliders are
   * among `colliders`, and its joints are removed already, since Rapier takes
   * both with a body, and one taken so would be removed a second time.
   *
   * So a body is taken out by Rapier's raw set, and its table swept once for
   * them all. `World.removeRigidBody` walks every collider of the world after
   * each, for those it took: ten thousand bodies went in 683 ms, and go in 5.9.
   */
  remove(colliders: readonly SolverCollider[], bodies: readonly SolverBody[]): void {
    const world = this.#world;
    for (const removed of colliders) {
      const collider = SolverCollider.rapierOf(removed);
      this.#leaving.push(collider.handle);
      world.removeCollider(collider, true);
    }
    for (const removed of bodies) {
      this.#characters.get(removed)?.free();
      this.#characters.delete(removed);
      const body = SolverBody.rapierOf(removed);
      SolverBody.letGo(removed);
      if (body === null) continue;
      world.bodies.raw.remove(
        body.handle,
        world.islands.raw,
        world.colliders.raw,
        world.softBodies.raw,
        world.impulseJoints.raw,
        world.multibodyJoints.raw,
      );
    }
    if (bodies.length > 0) world.bodies.unmapRemovedBodies();
  }

  /** Whether colliders left whose last exits the next step is to tell. */
  get owesExits(): boolean {
    return this.#leaving.length > 0;
  }

  /** One tick, and what started or stopped touching in it, onto the end of `heard`. */
  step(heard: PhysicsEvent[]): void {
    this.#run();
    this.#drainInto(heard);
    for (let i = 0; i < this.#leaving.length; i += 1) {
      const handle = this.#leaving[i];
      if (handle !== undefined) this.#held.delete(handle);
    }
    this.#leaving.length = 0;
  }

  /**
   * A step of no time, for the queries to see what was built since the last:
   * Rapier files colliders for its queries as it steps, and a world not yet
   * stepped answered none. It moves nothing — a ball resting on the ground kept
   * its place and no speed, two boxes built into each other stayed where they
   * were — and reports as started what touches already, which no step reports
   * again.
   *
   * A nanosecond rather than none: after a step of exactly no time, Rapier 0.21
   * panics (`unreachable`) at the next step once a body has been disabled — a
   * player built flying, or a script's `enabled = false` in `onStart` —, which
   * brought the whole world down. Gravity moves a body 5e-18 m in it.
   */
  refresh(heard: PhysicsEvent[]): void {
    this.#world.timestep = 1e-9;
    this.step(heard);
    this.#world.timestep = this.#fixedStep;
  }

  /**
   * The nearest collider a ray meets. `direction` is a unit, so that a distance
   * in or out is in metres: Rapier counts it in lengths of the direction, and
   * read 2.25 for a face 4.5 m along (0, 0, −2).
   */
  castRay(
    origin: Readonly<Vec3Like>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    scope: QueryScope,
  ): QueryHit | null {
    const ray = new RAPIER.Ray(origin, direction);
    // Solid or hollow tells only what a ray does inside a collider, and one
    // holding the origin is left out.
    const hit = this.#world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      ...this.#filter(scope, (collider) => collider.containsPoint(origin)),
    );
    const met = hit && this.#held.get(hit.collider.handle);
    if (!hit || !met) return null;
    const { x, y, z } = hit.normal;
    return {
      owner: met.owner,
      point: ray.pointAt(hit.timeOfImpact),
      normal: { x, y, z },
      distance: hit.timeOfImpact,
    };
  }

  /**
   * The nearest collider a shape meets, swept from `origin` along `direction`,
   * a unit as a ray's is.
   *
   * Passing out of what it starts touching: a ball resting on the ground, cast
   * along it, met the ground 4 mm on, its normal 45° off, and went on to the
   * wall once the ground was left out. With that left out it penetrates
   * nothing where it starts, so stopping at a penetration changes nothing.
   */
  castShape(
    shape: PrimitiveShape,
    origin: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    scope: QueryScope,
  ): QueryHit | null {
    const swept = describePrimitive(shape).shape;
    const hit = this.#world.castShape(
      origin,
      rotation,
      direction,
      swept,
      0,
      maxDistance,
      true,
      ...this.#filter(scope, (collider) => collider.intersectsShape(swept, origin, rotation)),
    );
    const met = hit && this.#held.get(hit.collider.handle);
    if (!hit || !met) return null;
    // On the collider met, in world space, though Rapier's doc says its own
    // frame: a wall's face 4.5 m ahead read (0, 1, −4.5), where it stands.
    const { witness1: point, normal1: normal } = hit;
    return {
      owner: met.owner,
      point: { x: point.x, y: point.y, z: point.z },
      normal: { x: normal.x, y: normal.y, z: normal.z },
      distance: hit.time_of_impact,
    };
  }

  /** Whose the colliders a shape holds or touches are, once for each. What it starts in is what it asks about. */
  overlap(
    shape: PrimitiveShape,
    center: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    scope: QueryScope,
  ): readonly ColliderOwner[] {
    const owners: ColliderOwner[] = [];
    this.#world.intersectionsWithShape(
      center,
      rotation,
      describePrimitive(shape).shape,
      (collider) => {
        const met = this.#held.get(collider.handle);
        if (met) owners.push(met.owner);
        return true;
      },
      ...this.#filter(scope, () => false),
    );
    return owners;
  }

  /**
   * Rapier's debug view as of the last step: every collider as it holds it,
   * each body's axes, each joint. Two new arrays per read, 840 KB in 0.7 ms for
   * a thousand boxes, for whoever draws it to keep.
   *
   * A body held out of the world — a flying player's, any disabled one — was
   * drawn where it was left. Its colliders read disabled, and leaving them out
   * takes its axes with them.
   */
  debugLines(): DebugLines {
    const { vertices, colors } = this.#world.debugRender(undefined, (collider) => collider.isEnabled());
    return { vertices, colors };
  }

  get stats(): SolverStats {
    return {
      colliders: this.#held.size,
      // The sizes of Rapier's JS tables, each set's `len()` being its map's.
      rapierBodies: this.#world.bodies.len(),
      rapierColliders: this.#world.colliders.len(),
      rapierJoints: this.#world.impulseJoints.len(),
      rapierControllers: this.#world.characterControllers.size,
    };
  }

  dispose(): void {
    this.#held.clear();
    this.#triggers.clear();
    this.#characters.clear();
    // Rapier says a queue must be freed by hand, and `world.free()` leaves it.
    this.#events.free();
    this.#world.bodies.forEach(({ userData }) => {
      if (userData instanceof SolverBody) SolverBody.letGo(userData);
    });
    this.#world.free();
  }

  /**
   * A step of Rapier's pipeline, handed what `World.step` hands it, without
   * what `World.step` does next: walk every handle through a callback from
   * WebAssembly, and each of its JS tables, to map what WebAssembly made and
   * unmap what it removed — 600 KB a step for a thousand bodies, asleep or not.
   * Nothing is made or removed in there: what this class makes or removes is in
   * or out of those tables at once, which `rapier.test.ts` holds Rapier to.
   */
  #run(): void {
    const world = this.#world;
    world.physicsPipeline.step(
      world.gravity,
      world.integrationParameters,
      world.islands,
      world.broadPhase,
      world.narrowPhase,
      world.bodies,
      world.colliders,
      world.softBodies,
      world.impulseJoints,
      world.multibodyJoints,
      world.ccdSolver,
      this.#events,
    );
  }

  /**
   * The step's events, by owner, onto the end of `heard`.
   *
   * Rapier's queue is read whole before the world is asked where any pair
   * touches, so nothing calls into Rapier from inside its own loop.
   */
  #drainInto(heard: PhysicsEvent[]): void {
    this.#drained.length = 0;
    this.#events.drainCollisionEvents(this.#onCollisionEvent);
    for (let i = 0; i < this.#drained.length; i += 1) {
      const event = this.#drained[i];
      if (event === undefined) continue;
      const { first, second, started } = event;
      const a = this.#held.get(first);
      const b = this.#held.get(second);
      // Every collider made here is in the table.
      if (!a || !b) continue;
      const sides = { a: a.owner, b: b.owner };
      const pair = first < second ? `${first} ${second}` : `${second} ${first}`;
      if (started ? a.isSensor || b.isSensor : this.#triggers.has(pair)) {
        if (started) this.#triggers.add(pair);
        else this.#triggers.delete(pair);
        heard.push({ ...sides, kind: started ? 'triggerEnter' : 'triggerExit' });
      } else if (!started) {
        heard.push({ ...sides, kind: 'collisionExit' });
      } else {
        heard.push({ ...sides, kind: 'collisionEnter', contact: this.#contactOf(a, b) });
      }
    }
  }

  /**
   * Where two colliders that have just begun touching touch, seen from `a`.
   *
   * Rapier starts a collision when the pair gains a solver contact, so there is
   * one to read: a ball landing touches at one point, under it; a box landing
   * flat at four, whose middle is its face's centre. A manifold's normal points
   * out of its first collider, which is `b` when Rapier holds the pair the other
   * way round (`flipped`), and `a` is pushed along the one out of `b`. The
   * impulse is what held them apart through the tick: a 2 kg ball landing at
   * 5.4 m/s read 11.12 N·s, its m·v and its weight over the tick.
   */
  #contactOf(a: SolverCollider, b: SolverCollider): Omit<Collision, 'other'> {
    const first = SolverCollider.rapierOf(a);
    const second = SolverCollider.rapierOf(b);
    const points: Vec3Like[] = [];
    const normals: Vec3Like[] = [];
    let impulse = 0;
    this.#world.contactPair(first, second, (manifold, flipped) => {
      for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i);
      const touching = manifold.numSolverContacts();
      for (let i = 0; i < touching; i++) {
        const point = manifold.solverContactPoint(i);
        if (point) points.push(point);
      }
      if (touching === 0) return;
      const n = manifold.normal();
      normals.push(flipped ? n : { x: -n.x, y: -n.y, z: -n.z });
    });
    // Never taken, a collision starting with a solver contact; here so that no
    // NaN can leave this module.
    if (points.length === 0) points.push(first.translation(), second.translation());
    const sum = points.reduce(
      (total, p) => ({ x: total.x + p.x, y: total.y + p.y, z: total.z + p.z }),
      { x: 0, y: 0, z: 0 },
    );
    const count = points.length;
    return {
      point: { x: sum.x / count, y: sum.y / count, z: sum.z / count },
      normal: normals[0] ?? { x: 0, y: 1, z: 0 },
      impulse,
    };
  }

  #filter(scope: QueryScope, startsIn: (collider: RAPIER.Collider) => boolean): ReturnType<typeof filterOf> {
    return filterOf(scope, scope.layers && this.#bitsOf(scope.layers), this.#held, startsIn);
  }
}
