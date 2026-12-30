import {
  assertDefined,
  componentEntities,
  createEntity,
  decodeScene,
  findComponent,
  fixedId,
  serializeScene,
  unwrap,
  type ComponentDoc,
} from '@three-studio/core';
import {
  colliderType,
  createJointMotion,
  jointFrame,
  jointType,
  rigidBodyType,
  type JointComponent,
  type JointKind,
} from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { adding, close, nest, one, sceneWith, typesAdding } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';

const registries = gameRegistries();

/*
 * A joint holds the entity it names, and the frame its two bodies are held in.
 */

describe('a stored joint', () => {
  it('keeps the entity it names, and the world it is held to', () => {
    const frame = fixedId('entity', 'frame');
    const stored = (joint: JointComponent) => unwrap(jointType.decode(JSON.parse(JSON.stringify(joint)), []), 'joint');
    expect(stored({ ...jointType.create(), connectedEntityId: frame }).connectedEntityId).toBe(frame);
    expect(stored(jointType.create()).connectedEntityId).toBeNull();
  });
});

describe('jointFrame', () => {
  const hinge = (axis: [number, number, number]): JointComponent => ({
    ...jointType.create(),
    motion: { ...createJointMotion('hinge'), axis },
  });

  it("places the anchor at the entity's scale and makes the axis unit, unstretched", () => {
    const joint: JointComponent = { ...hinge([0, 0, 2]), anchor: [1, 1, 1] };
    close(jointFrame(joint, [1, 2, 0.5]).anchor, [1, 2, 0.5]);
    close(jointFrame(joint, [1, 1, 1]).axis, [0, 0, 1]);

    close(jointFrame(hinge([0, 0, 0]), [1, 1, 1]).axis, [0, 1, 0]);
    // Turned with its entity, never stretched: a door scaled tall keeps its
    // hinge where it was drawn.
    close(jointFrame(hinge([1, 1, 0]), [1, 3, 1]).axis, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  });

  it('turns nothing for a Fixed or a Spring joint, whose frame is up', () => {
    for (const kind of ['fixed', 'spring'] as const) {
      close(jointFrame({ ...jointType.create(), motion: createJointMotion(kind) }, [1, 1, 1]).axis, [0, 1, 0]);
    }
  });
});

/** Each motion as `createJointMotion` made it, but its kind. */
const MOTIONS = {
  fixed: {},
  hinge: {
    axis: [0, 1, 0],
    limits: { enabled: false, min: -Math.PI / 2, max: Math.PI / 2 },
    motor: { enabled: false, speed: Math.PI / 2, maxForce: 1000 },
  },
  slider: { axis: [0, 1, 0], limits: { enabled: false, min: -1, max: 1 }, motor: { enabled: false, speed: 1, maxForce: 1000 } },
  spring: { stiffness: 100, damping: 5 },
} as const satisfies Record<JointKind, object>;

describe('a joint', () => {
  it('starts as a hinge held to the world, at its entity\'s middle', () => {
    expect(jointType.create()).toEqual({
      id: expect.any(String),
      type: 'joint',
      motion: { kind: 'hinge', ...MOTIONS.hinge },
      connectedEntityId: null,
      anchor: [0, 0, 0],
      enableCollision: false,
    });
  });

  it.each(Object.entries(MOTIONS))('has a %s motion at the settings it had', (kind, settings) => {
    const motion: unknown = { kind, ...settings };

    expect(createJointMotion(jointKind(kind))).toEqual(motion);
  });

  it('comes back from a file equal, and names the body it is connected to', () => {
    const frame = createEntity('Frame');
    const joint = { ...jointType.create(), motion: createJointMotion('slider'), connectedEntityId: frame.entity.id } satisfies ComponentDoc;
    const door = createEntity('Door', [joint]);
    const json = serializeScene(registries, sceneWith([frame, door]));

    expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), door.entity.id, 'joint')).toEqual(joint);
    expect(componentEntities(registries, joint)).toEqual([frame.entity.id]);
  });

  it('refuses a motion this build does not know, and a malformed limit, naming where', () => {
    const template = createEntity('Door', [jointType.create()]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));
    const [id] = Object.keys(file.components.joint[template.entity.id]);
    const where = `components.joint.${template.entity.id}.${id}`;
    const stored = file.components.joint[template.entity.id][id ?? ''];
    stored.motion.limits.min = 'low';

    const refusal = (): unknown => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    expect(refusal).toThrow(`${where}.motion.limits.min: expected a finite number, found "low"`);
    stored.motion = { kind: 'ball' };
    expect(refusal).toThrow(`${where}.motion.kind: expected one of "fixed", "hinge", "slider", "spring"`);
  });

  it('is at version 1', () => {
    expect(jointType.version).toBe(1);
  });
});

describe('the companions a joint brings', () => {
  it('brings a dynamic Rigid Body to a Cube, and that body its Collider', () => {
    const components = adding(registries, 'joint', createMeshEntity('box'));

    expect(components?.map((component) => component.type)).toEqual(['joint', 'rigidBody', 'collider']);
    expect(one(components, 'rigidBody')).toMatchObject({ bodyType: 'dynamic' });
    expect(one(components, 'collider')).toMatchObject({ shape: { kind: 'box' } });
  });

  it('brings none to a child of a body, which moves with it', () => {
    const hinge = createEntity('Hinge');
    const door = nest(createEntity('Door', [rigidBodyType.create(), colliderType.create()]), hinge);

    expect(typesAdding(registries, 'joint', hinge, sceneWith([door, hinge]))).toEqual(['joint']);
  });

  it('brings none beside a Rigid Body, and asks nothing of the body it finds', () => {
    // The body has no collider: one is brought with a body, never to one.
    expect(typesAdding(registries, 'joint', createEntity('Cart', [rigidBodyType.create()]))).toEqual(['joint']);
  });
});

function jointKind(kind: string): JointKind {
  const known = Object.keys(MOTIONS).find((key): key is JointKind => key === kind);
  return assertDefined(known, `the motion ${kind}`);
}
