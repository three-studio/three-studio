import { rigidbodyType } from '@three-studio/physics/core';
import { Behaviour } from '@three-studio/runtime';
import { Quaternion, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  block,
  physicsRig,
  standInForTheBrowser,
  takeTheBrowserBack,
  withBody,
  withScript,
} from './rig';

/*
 * A body teleported is put at a pose at once, whatever drives it, its entity
 * with it, its velocities kept.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

describe('a teleported body', () => {
  it('is there at once, drawn there, and falls as fast', async () => {
    const ball = withBody('sphere', [0, 10, 0]);
    const rig = await physicsRig([ball]);
    const id = ball.entity.id;
    rig.run(0.5);

    const body = rig.body(id);
    const falling = body.linearVelocity.y;
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    body.teleport({ x: 5, y: 10, z: 0 }, turn);

    const there = new Vector3(5, 10, 0);
    expect(rig.solved(id).position.distanceTo(there)).toBeLessThan(1e-6);
    expect(rig.drawn(id).position.distanceTo(there)).toBeLessThan(1e-6);
    expect(rig.solved(id).quaternion.angleTo(turn)).toBeLessThan(1e-6);
    expect(body.linearVelocity.y).toBe(falling);

    // Half a tick, run by no tick: drawn where it was put, not sweeping in from x = 0.
    rig.run(1 / 120, 120);
    expect(Math.abs(rig.drawn(id).position.x - 5)).toBeLessThan(1e-6);

    rig.run(0.1);
    // From rest it would drop 5 cm. Keeping its half second of fall, about 54.
    expect(10 - rig.solved(id).position.y).toBeGreaterThan(0.4);
  });

  it('stays where it is put, Kinematic, and flings nothing', async () => {
    // Its entity left where it was, the next tick's follow pulled the platform
    // back at 600 m/s, through the crate resting on it.
    const platform = block([0, -0.25, 0], [8, 0.5, 8]);
    platform.components.push({ ...rigidbodyType.create(), bodyType: 'kinematicPosition' });
    const crate = withBody('box', [0, 0.5, 0]);
    const rig = await physicsRig([platform, crate]);
    rig.run(1);

    rig.body(platform.entity.id).teleport({ x: 10, y: -0.25, z: 0 });
    rig.run(0.5);

    expect(Math.abs(rig.solved(platform.entity.id).position.x - 10)).toBeLessThan(1e-6);
    expect(Math.abs(rig.drawn(platform.entity.id).position.x - 10)).toBeLessThan(1e-6);
    // Left behind, the crate falls straight down.
    const { x, z } = rig.body(crate.entity.id).linearVelocity;
    expect(Math.hypot(x, z)).toBeLessThan(1e-3);
    expect(rig.solved(crate.entity.id).position.y).toBeLessThan(0);
  });

  it('is moved, not turned, when handed no rotation', async () => {
    const ball = withBody('sphere', [0, 0, 0], { gravityScale: 0, angularDamping: 0 });
    const rig = await physicsRig([ball]);
    const body = rig.body(ball.entity.id);
    body.angularVelocity = { x: 0, y: 3, z: 0 };
    rig.run(0.2);

    const turned = body.rotation;
    const spin = body.angularVelocity;
    body.teleport({ x: 2, y: 0, z: 0 });

    expect(rig.solved(ball.entity.id).position.distanceTo(new Vector3(2, 0, 0))).toBeLessThan(1e-6);
    expect(body.rotation).toEqual(turned);
    expect(body.angularVelocity).toEqual(spin);
    expect(Math.abs(spin.y - 3)).toBeLessThan(1e-4);
  });

  it('ignores a place that is not a number, and a rotation with no direction', async () => {
    const ball = withBody('sphere', [0, 0, 0], { gravityScale: 0 });
    const rig = await physicsRig([ball]);
    const id = ball.entity.id;
    const solved = rig.solved(id);
    const drawn = rig.drawn(id);

    const body = rig.body(id);
    body.teleport({ x: NaN, y: 0, z: 0 });
    body.teleport({ x: 3, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 0 });
    body.teleport({ x: 3, y: 0, z: 0 }, { x: 0, y: Infinity, z: 0, w: 1 });

    expect(rig.solved(id).position.toArray()).toEqual(solved.position.toArray());
    expect(rig.solved(id).quaternion.toArray()).toEqual(solved.quaternion.toArray());
    expect(rig.drawn(id).position.toArray()).toEqual(drawn.position.toArray());
    expect(rig.drawn(id).quaternion.toArray()).toEqual(drawn.quaternion.toArray());
  });

  it('is drawn from where a script put it between two ticks of one frame', async () => {
    let ticks = 0;
    class Jumps extends Behaviour {
      override onFixedUpdate() {
        ticks += 1;
        if (ticks !== 2) return;
        if (this.entity.name === 'Told') this.body.teleport({ x: 5, y: 0, z: 0 });
        else this.transform.position.x = 5;
      }
    }
    for (const name of ['Told', 'Written']) {
      ticks = 0;
      const ball = withScript(withBody('sphere', [0, 0, 0], { gravityScale: 0 }), Jumps);
      ball.entity.name = name;
      const rig = await physicsRig([ball]);

      rig.world.frame(rig.world.fixedStep * 2.5);

      expect(ticks).toBe(2);
      expect(Math.abs(rig.drawn(ball.entity.id).position.x - 5)).toBeLessThan(1e-6);
      expect(Math.abs(rig.solved(ball.entity.id).position.x - 5)).toBeLessThan(1e-6);
    }
  });

  it('is there when a script writes its entity’s transform, keeping its speed', async () => {
    class Moves extends Behaviour {
      override onUpdate() {
        if (this.time > 0.1 && this.transform.position.x < 4) this.transform.position.set(5, 5, 0);
      }
    }
    const ball = withScript(withBody('sphere', [0, 5, 0], { gravityScale: 0, interpolate: false }), Moves);
    const rig = await physicsRig([ball]);
    rig.body(ball.entity.id).linearVelocity = { x: 2, y: 0, z: 0 };

    rig.run(0.25);

    const { position } = rig.solved(ball.entity.id);
    expect(position.y).toBeCloseTo(5, 6);
    expect(position.x).toBeGreaterThan(5);
    expect(position.x).toBeLessThan(5.3);
    expect(rig.body(ball.entity.id).linearVelocity.x).toBeCloseTo(2, 6);
  });
});
