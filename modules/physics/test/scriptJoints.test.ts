import { assertDefined, createEntity } from '@three-studio/core';
import { createJointMotion } from '@three-studio/physics/core';
import { physicsOf } from '@three-studio/physics/runtime';
import { Behaviour } from '@three-studio/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { scriptPhysicsFor } from '../src/runtime/scriptMembers';
import { componentOf, physicsRig, standInForTheBrowser, takeTheBrowserBack, withBody, withJoint, withScript } from './rig';

/*
 * Scripts read a joint and drive its motor through `this.physics.joint`, by
 * the entity that carries it.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** Opens its own door with the joint's motor, and reads how far it has opened. */
class Opener extends Behaviour {
  static opened: number | null = null;

  override onStart() {
    const joint = this.physics.joint(this.entity.id);
    if (!joint) return;
    joint.motorSpeed = 2;
    joint.motorEnabled = true;
  }

  override onUpdate() {
    Opener.opened = this.physics.joint(this.entity.id)?.position ?? null;
  }
}

describe('a script and a joint', () => {
  it('a script opens a door with its motor, and reads it open', async () => {
    const motion = createJointMotion('hinge');
    const door = withScript(
      withJoint(withBody('box', [0.5, 1, 0]), {
        anchor: [-0.5, 0, 0],
        motion: { ...motion, limits: { enabled: true, min: 0, max: Math.PI / 2 } },
      }),
      Opener,
    );
    const rig = await physicsRig([door]);

    rig.run(1.5);

    expect(Math.abs((Opener.opened ?? 0) - Math.PI / 2)).toBeLessThan(0.01);
  });

  it('a motor a script set outlives a change on the entity its joint names, and not a change of the joint', async () => {
    const post = withBody('box', [0, 1, 0], { bodyType: 'fixed' });
    const door = withJoint(withBody('box', [1, 1, 0]), {
      anchor: [-0.5, 0, 0],
      connectedEntityId: post.entity.id,
      motion: createJointMotion('hinge'),
    });
    const rig = await physicsRig([post, door]);
    const joint = assertDefined(physicsOf(rig.world)?.joint(door.entity.id), 'the door’s joint');
    joint.motorSpeed = 2;
    joint.motorEnabled = true;

    // The joint is handed back as it is: what it names was changed.
    rig.world.putComponent(post.entity.id, { ...componentOf(post, 'mesh'), castShadow: false });
    rig.world.reconcile();
    expect([joint.motorEnabled, joint.motorSpeed]).toEqual([true, 2]);

    rig.world.putComponent(door.entity.id, { ...componentOf(door, 'joint'), enableCollision: true });
    rig.world.reconcile();
    expect(joint.motorEnabled).toBe(false);
  });

  it('with no physics, `joint` finds nothing, quietly', () => {
    const said: string[] = [];
    const physics = scriptPhysicsFor(null, sceneWith([]), createEntity('Lone').entity, (line) => said.push(line));

    expect(physics.joint('anything')).toBeNull();
    expect(said).toEqual([]);
  });
});
