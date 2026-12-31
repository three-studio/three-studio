import type { EntityTemplate } from '@three-studio/core';
import { createJointMotion } from '@three-studio/physics/core';
import { physicsOf, type BodyHandle, type CharacterController, type JointHandle } from '@three-studio/physics/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHARACTER,
  componentOf,
  ground,
  physicsRig,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withJoint,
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

    rig.world.deleteComponent(crate.entity.id, componentOf(crate, 'rigidBody').id);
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

/** A handle read, written and read again: as a joint that has no motor answers, at 0. */
function expectNoJoint(joint: JointHandle): void {
  const readsAsNothing = (): void => {
    expect(joint.position).toBe(0);
    expect(joint.motorEnabled).toBe(false);
    expect(joint.motorSpeed).toBe(0);
    expect(joint.motorMaxForce).toBe(0);
  };
  readsAsNothing();
  joint.motorEnabled = true;
  joint.motorSpeed = 4;
  joint.motorMaxForce = 20;
  readsAsNothing();
}

describe('a joint’s handle, once its joint is gone', () => {
  /** A ball that its motor turns about x, against the world. */
  const wheel = (): EntityTemplate => {
    const made = createJointMotion('hinge');
    return withJoint(withBody('sphere', [0, 2, 0]), {
      motion: { ...made, axis: [1, 0, 0], motor: { enabled: true, speed: 4, maxForce: 20 } },
    });
  };
  const turning = async (): Promise<{ rig: PhysicsRig; joint: JointHandle; ends: readonly EntityTemplate[] }> => {
    const [floor, turned, ball] = [ground(), wheel(), withBody('sphere', [5, 40, 0])];
    const rig = await physicsRig([floor, turned, ball]);
    rig.run(0.2);
    const joint = physicsOf(rig.world)?.joint(turned.entity.id);
    if (!joint) throw new Error('The wheel was given no joint.');
    expect(joint.position).toBeGreaterThan(0.1);
    return { rig, joint, ends: [floor, turned, ball] };
  };

  it('reads as nothing after its entity is destroyed, and the game goes on', async () => {
    const { rig, joint, ends } = await turning();
    const [floor, turned, ball] = ends;
    if (!floor || !turned || !ball) throw new Error('Three were made.');
    const said = [...rig.world.warnings];

    rig.world.destroy(turned.entity.id);
    rig.run(0.1);

    expectNoJoint(joint);
    expectTheRestGoesOn(rig, ball, floor, said);
  });

  it('reads as nothing after Stop', async () => {
    const { rig, joint } = await turning();
    rig.world.dispose();
    expectNoJoint(joint);
  });
});

describe('a character, once its body is gone', () => {
  const DOWN = { x: 0.01, y: -1 / 60, z: 0 };
  const LEVEL = { x: 0, y: 0, z: 0, w: 1 };

  const standing = async (): Promise<{
    readonly rig: PhysicsRig;
    readonly character: CharacterController;
    readonly floor: EntityTemplate;
    readonly walker: EntityTemplate;
    readonly ball: EntityTemplate;
  }> => {
    const [floor, walker, ball] = [ground(), withBody('capsule', [0, 1.02, 0]), withBody('sphere', [5, 40, 0])];
    const rig = await physicsRig([floor, walker, ball]);
    const character = physicsOf(rig.world)?.createCharacterController(walker.entity.id, CHARACTER);
    if (!character) throw new Error('The capsule was given no character.');
    for (let tick = 0; tick < 10; tick += 1) {
      character.move(DOWN, LEVEL);
      rig.run(1 / 60);
    }
    expect(character.grounded).toBe(true);
    return { rig, character, floor, walker, ball };
  };
  const expectNoMove = (character: CharacterController): void => {
    expect(character.move(DOWN, LEVEL)).toEqual(NOWHERE);
    expect(character.grounded).toBe(false);
  };

  it('moves nothing after its entity is destroyed, and the game goes on', async () => {
    const { rig, character, floor, walker, ball } = await standing();
    const said = [...rig.world.warnings];

    rig.world.destroy(walker.entity.id);
    rig.run(0.1);

    expectNoMove(character);
    expectTheRestGoesOn(rig, ball, floor, said);
  });

  it('moves nothing after Stop', async () => {
    const { rig, character } = await standing();
    rig.world.dispose();
    expectNoMove(character);
  });
});
