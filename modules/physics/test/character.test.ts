import { Quaternion, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { physicsOf } from '@three-studio/physics/runtime';
import { CHARACTER, ground, physicsRig, standInForTheBrowser, takeTheBrowserBack, withBody } from './rig';

/*
 * A character is a tool the world lends a behaviour: it moves its body by the
 * caller's numbers, and the world writes that body to its entity as it writes
 * every other.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

describe('a character', () => {
  it('moves nothing for a move that is not a number, walks on after it, and keeps its turn for a rotation of zero', async () => {
    // An infinite move handed Rapier's controller a target that is not a
    // number: the character stood where it was, and never moved again.
    const capsule = withBody('capsule', [0, 1.1, 0]);
    const rig = await physicsRig([ground(), capsule]);
    const id = capsule.entity.id;
    const character = physicsOf(rig.world)?.createCharacterController(id, CHARACTER);
    if (!character) throw new Error('The capsule was given no character.');

    // Settled as the Player Controller holds a player down: 1 m/s.
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    for (let tick = 0; tick < 30; tick++) {
      character.move({ x: 0, y: -1 / 60, z: 0 }, turn);
      rig.run(1 / 60);
    }
    const settled = rig.solved(id);

    for (const bad of [NaN, Infinity]) {
      expect(character.move({ x: bad, y: 0, z: 0 }, turn)).toEqual({ x: 0, y: 0, z: 0 });
      rig.run(1 / 60);
      expect(rig.solved(id).position.distanceTo(settled.position)).toBeLessThan(1e-6);
    }
    // Into the caller's vector when it keeps one, a refused move's included.
    const into = { x: 7, y: 7, z: 7 };
    expect(character.move({ x: NaN, y: 0, z: 0 }, turn, into)).toBe(into);
    expect(into).toEqual({ x: 0, y: 0, z: 0 });

    expect(character.move({ x: 0.01, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 0 }, into)).toBe(into);
    rig.run(1 / 60);
    const { position, quaternion } = rig.solved(id);
    expect(quaternion.angleTo(settled.quaternion)).toBeLessThan(1e-6);
    expect(Math.abs(position.x - settled.position.x - 0.01)).toBeLessThan(1e-4);
  });
});
