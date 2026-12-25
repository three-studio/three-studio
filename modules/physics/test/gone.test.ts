import type { EntityTemplate } from '@three-studio/core';
import { physicsOf, type BodyHandle } from '@three-studio/physics/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  componentOf,
  ground,
  physicsRig,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  type PhysicsRig,
} from './rig';

/*
 * A handle kept longer than what it names: a script that holds an enemy's body
 * and reads it after the enemy died. The solver takes back what it removes, and
 * reading it again threw — `unreachable`, out of WebAssembly —, after which
 * every call threw too: the frames, the queries, and Stop with them. What is
 * gone reads as nothing, and is written nothing.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const NOWHERE = { x: 0, y: 0, z: 0 };
const UP = { x: 0, y: 5, z: 0 };

/** Each member read, each written, and read again: as `this.body` answers with no body. */
function expectNothing(body: BodyHandle): void {
  const readsAsNothing = (): void => {
    expect(body.position).toEqual(NOWHERE);
    expect(body.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(body.enabled).toBe(false);
    expect(body.mass).toBe(0);
    expect(body.linearVelocity).toEqual(NOWHERE);
    expect(body.angularVelocity).toEqual(NOWHERE);
  };
  readsAsNothing();
  body.enabled = true;
  body.linearVelocity = UP;
  body.angularVelocity = UP;
  body.addForce(UP);
  body.addForce(UP, UP);
  body.applyImpulse(UP);
  body.applyImpulse(UP, UP);
  body.addTorque(UP);
  body.applyTorqueImpulse(UP);
  body.teleport(UP);
  body.teleport(UP, { x: 0, y: 1, z: 0, w: 0 });
  readsAsNothing();
}

/** A ball still falls, a ray still meets the ground, the world said no more than `said`, and goes when asked. */
function expectTheRestGoesOn(
  rig: PhysicsRig,
  ball: EntityTemplate,
  floor: EntityTemplate,
  said: readonly string[],
): void {
  const { y } = rig.solved(ball.entity.id).position;
  rig.run(0.2);
  expect(rig.solved(ball.entity.id).position.y).toBeLessThan(y - 0.1);
  const met = physicsOf(rig.world)?.raycast({ x: 9, y: 3, z: 9 }, { x: 0, y: -1, z: 0 }, 5);
  expect(met?.entity.id).toBe(floor.entity.id);
  expect(rig.world.warnings).toEqual(said);
  expect(() => rig.world.dispose()).not.toThrow();
}

describe('a body’s handle, once its body is gone', () => {
  it('reads as nothing after its entity is destroyed, and the game goes on', async () => {
    const floor = ground();
    const enemy = withBody('box', [0, 0.5, 0]);
    const ball = withBody('sphere', [5, 40, 0]);
    const rig = await physicsRig([floor, enemy, ball]);
    const said = [...rig.world.warnings];
    const body = rig.body(enemy.entity.id);
    body.addForce(UP);

    rig.world.destroy(enemy.entity.id);
    rig.run(0.1);

    expectNothing(body);
    expectTheRestGoesOn(rig, ball, floor, said);
  });

  it('reads as nothing after its Rigid Body is deleted, and moves neither its entity nor the body made since', async () => {
    const floor = ground();
    const crate = withBody('box', [0, 0.5, 0]);
    const ball = withBody('sphere', [5, 40, 0]);
    const rig = await physicsRig([floor, crate, ball]);
    rig.run(0.1);
    const said = [...rig.world.warnings];
    const body = rig.body(crate.entity.id);
    const drawn = rig.drawn(crate.entity.id).position;

    rig.world.deleteComponent(crate.entity.id, componentOf(crate, 'rigidbody').id);
    rig.run(0.1);

    // Its Collider is level geometry now, on a body of its own.
    const since = rig.body(crate.entity.id);
    expect(since).not.toBe(body);
    expectNothing(body);
    expect(rig.drawn(crate.entity.id).position.distanceTo(drawn)).toBeLessThan(1e-3);
    expect(since.position.y).toBeCloseTo(drawn.y, 3);
    expectTheRestGoesOn(rig, ball, floor, said);
  });

  it('reads as nothing after Stop', async () => {
    const crate = withBody('box', [0, 0.5, 0]);
    const rig = await physicsRig([ground(), crate]);
    rig.run(0.1);
    const body = rig.body(crate.entity.id);

    rig.world.dispose();

    expectNothing(body);
  });
});
