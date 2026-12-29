import {
  assertDefined,
  componentAssets,
  createEntity,
  createPrefabInstance,
  decodeScene,
  entitiesWith,
  entityWorldMatrixPath,
  expandPrefabs,
  findComponent,
  fixedId,
  instancedId,
  serializeScene,
  unknownComponentTypes,
  unwrap,
  type EntityDoc,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import {
  bodyOf,
  colliderType,
  collidersOfBody,
  jointEnds,
  jointType,
  physicsBodies,
  rigidbodyType,
  type JointComponent,
  type RigidBodyComponent,
} from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { adding, nest, one, prefabWith, sceneWith, typesAdding } from '../../../packages/core/test/fixtures';
import { gameRegistries, kernelRegistries } from './registries';

const registries = gameRegistries();

/*
 * Which body each collider rides: the nearest Rigid Body up the tree, or, with
 * none above it, a fixed body of its own entity.
 */

const withRigidBody = (name: string) => createEntity(name, [rigidbodyType.create()]);
const withCollider = (name: string) => createEntity(name, [colliderType.create()]);
const PREFAB = fixedId('asset', 'prefab-1');

/**
 * A, a body, carrying B and B's child C; under A, D with a body and a collider
 * of its own, and E under D; F, level geometry; G, a body with nothing on it.
 */
function tree(): Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G', EntityTemplate> {
  const parts = {
    A: withRigidBody('A'),
    B: withCollider('B'),
    C: withCollider('C'),
    D: createEntity('D', [rigidbodyType.create(), colliderType.create()]),
    E: withCollider('E'),
    F: withCollider('F'),
    G: withRigidBody('G'),
  };
  nest(parts.A, nest(parts.B, parts.C), nest(parts.D, parts.E));
  return parts;
}

describe('physicsBodies', () => {
  it('rides each collider on the nearest Rigid Body up the tree, its own entity’s included', () => {
    const parts = tree();
    const bodies = physicsBodies(sceneWith(Object.values(parts)));

    const carried = (name: keyof typeof parts) => new Set(bodies.get(parts[name].entity.id));
    const ids = (...names: (keyof typeof parts)[]) => new Set(names.map((name) => parts[name].entity.id));
    expect(bodies.size).toBe(4);
    expect(carried('A')).toEqual(ids('B', 'C'));
    expect(carried('D')).toEqual(ids('D', 'E'));
    expect(carried('F')).toEqual(ids('F'));
    expect(carried('G')).toEqual(ids());
  });

  it('walks up, so a prefab’s contents ride the body that placed them', () => {
    const crate = withCollider('Crate');
    const prefab = prefabWith('Crate', [crate], crate.entity.id);
    const cart = withRigidBody('Cart');
    const placed = createEntity('Placed', [createPrefabInstance(PREFAB)]);
    nest(cart, placed);

    const { scene } = expandPrefabs(registries, sceneWith([cart, placed]), new Map([[PREFAB, prefab]]));

    // The copy names the entity that placed it as its parent, which does not
    // name it back: a walk down from the cart would miss it.
    const copy = instancedId(placed.entity.id, crate.entity.id);
    expect(scene.entities.get(placed.entity.id)?.children).not.toContain(copy);
    expect(physicsBodies(scene).get(cart.entity.id)).toEqual([copy]);
  });

  it('reads only the colliders and what lies above them', () => {
    const parts = Object.values(tree());
    const props = Array.from({ length: 200 }, (_, i) => createEntity(`Prop ${i}`));
    const scene = sceneWith([...parts, ...props]);
    const read = new Set<EntityId>();
    const watched = {
      ...scene,
      entities: new (class extends Map<EntityId, EntityDoc> {
        override get(id: EntityId) {
          read.add(id);
          return super.get(id);
        }
        override has(id: EntityId) {
          read.add(id);
          return super.has(id);
        }
      })(scene.entities),
    };

    physicsBodies(watched);

    const colliders = entitiesWith(scene, 'collider');
    const above = new Set(colliders.flatMap((id) => entityWorldMatrixPath(scene, id)));
    expect(read.size).toBeGreaterThan(0);
    for (const key of read) expect(above).toContain(key);
  });
});

describe('bodyOf', () => {
  it('names the body a collider rides', () => {
    const parts = tree();
    const scene = sceneWith(Object.values(parts));

    const body = (name: keyof typeof parts) => bodyOf(scene, parts[name].entity.id);
    expect(body('B')).toBe(parts.A.entity.id);
    expect(body('C')).toBe(parts.A.entity.id);
    expect(body('D')).toBe(parts.D.entity.id);
    expect(body('E')).toBe(parts.D.entity.id);
    expect(body('F')).toBeNull();
    expect(body('G')).toBe(parts.G.entity.id);
  });

  it('walks up, so a prefab’s root placed under a body rides it', () => {
    const crate = withCollider('Crate');
    const prefab = prefabWith('Crate', [crate], crate.entity.id);
    const cart = withRigidBody('Cart');
    const placed = createEntity('Placed', [createPrefabInstance(PREFAB)]);
    nest(cart, placed);

    const { scene } = expandPrefabs(registries, sceneWith([cart, placed]), new Map([[PREFAB, prefab]]));

    expect(bodyOf(scene, instancedId(placed.entity.id, crate.entity.id))).toBe(cart.entity.id);
  });
});

describe('collidersOfBody', () => {
  it('answers for a body not added yet', () => {
    const h = createEntity('H');
    const i = withCollider('I');
    const j = withRigidBody('J');
    const k = withCollider('K');
    nest(h, i, nest(j, k));

    expect(collidersOfBody(sceneWith([h, i, j, k]), h.entity.id)).toEqual([i.entity.id]);
  });
});

describe('jointEnds', () => {
  it('names the bodies a joint holds, or why it holds none', () => {
    // A, a body, carrying B's collider and C, an empty "Hinge"; D, level
    // geometry; E, an empty entity.
    const a = withRigidBody('A');
    const b = withCollider('B');
    const c = createEntity('Hinge');
    const d = withCollider('D');
    const e = createEntity('E');
    nest(a, b, c);
    const scene = sceneWith([a, b, c, d, e]);
    const id = (template: EntityTemplate) => template.entity.id;
    const joint = (connectedEntity: EntityId | null): JointComponent => ({ ...jointType.create(), connectedEntity });

    expect(jointEnds(scene, id(c), joint(null))).toEqual({ holds: true, own: id(a), other: null });
    expect(jointEnds(scene, id(c), joint(id(d)))).toEqual({ holds: true, own: id(a), other: id(d) });
    expect(jointEnds(scene, id(c), joint(id(e)))).toEqual({ holds: false, why: 'otherNoBody' });
    expect(jointEnds(scene, id(c), joint(fixedId('entity', 'gone')))).toEqual({ holds: false, why: 'gone' });
    expect(jointEnds(scene, id(e), joint(null))).toEqual({ holds: false, why: 'noBody' });
    expect(jointEnds(scene, id(b), joint(id(a)))).toEqual({ holds: false, why: 'same' });
  });
});

describe('a rigid body', () => {
  it('starts as its factory made it, its locks named axes, at version 1', () => {
    expect(rigidbodyType.create()).toEqual({
      id: expect.any(String),
      type: 'rigidbody',
      bodyType: 'dynamic',
      mass: 1,
      linearDamping: 0,
      angularDamping: 0.05,
      gravityScale: 1,
      ccd: false,
      interpolate: true,
      lockPosition: { x: false, y: false, z: false },
      lockRotation: { x: false, y: false, z: false },
    });
    expect(rigidbodyType.version).toBe(1);
  });

  it('is a fresh value each time: no two share their locks', () => {
    expect(rigidbodyType.create().lockPosition).not.toBe(rigidbodyType.create().lockPosition);
  });

  const heavy: RigidBodyComponent = {
    ...rigidbodyType.create(),
    bodyType: 'kinematicPosition',
    mass: 3,
    lockPosition: { x: true, y: false, z: true },
    lockRotation: { x: false, y: true, z: false },
  };

  it('comes back from a file equal, and names no asset', () => {
    const template = createEntity('Crate', [heavy]);
    const json = serializeScene(registries, sceneWith([template]));

    expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), template.entity.id, 'rigidbody')).toEqual(heavy);
    expect(componentAssets(registries, heavy)).toEqual([]);
  });

  it('is refused for a lock that names no axes, or misses one, naming where', () => {
    const template = createEntity('Crate', [heavy]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));
    const where = `components.rigidbody.${template.entity.id}.${heavy.id}`;
    const stored = assertDefined(file.components.rigidbody[template.entity.id][heavy.id], 'the stored body');
    stored.lockPosition = [true, false, true];
    delete stored.lockRotation.y;

    const refusal = (): unknown => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    expect(refusal).toThrow(`${where}.lockPosition: expected an object`);
    expect(refusal).toThrow(`${where}.lockRotation.y: is missing`);
  });
});

describe('the companions a rigid body brings', () => {
  const withCollider = (name: string): EntityTemplate => createEntity(name, [colliderType.create()]);

  it('brings a Collider guessed from the entity\'s mesh', () => {
    const cube = createMeshEntity('box');
    const components = adding(registries, 'rigidbody', cube);

    expect(components?.map((component) => component.type)).toEqual(['rigidbody', 'collider']);
    expect(one(components, 'collider')).toMatchObject({ shape: { kind: 'box', size: [1, 1, 1] } });
    expect(one(components, 'rigidbody')).toMatchObject({ bodyType: 'dynamic' });
  });

  it('brings none to an entity whose children carry colliders, which ride it', () => {
    const wheels = [withCollider('Wheel'), withCollider('Wheel')];
    const cart = nest(createEntity('Cart'), ...wheels);

    expect(typesAdding(registries, 'rigidbody', cart, sceneWith([cart, ...wheels]))).toEqual(['rigidbody']);
  });

  it('counts no child that has a body of its own', () => {
    const trailer = createEntity('Trailer', [rigidbodyType.create(), colliderType.create()]);
    const cart = nest(createEntity('Cart'), trailer);

    expect(typesAdding(registries, 'rigidbody', cart, sceneWith([cart, trailer]))).toEqual(['rigidbody', 'collider']);
  });

  it('counts the colliders of a prefab placed under it, in the expanded scene', () => {
    const crate = withCollider('Crate');
    const CRATE = fixedId('asset', 'crate');
    const prefabs = new Map([[CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }]]);
    const placed = createEntity('Crate', [createPrefabInstance(CRATE)]);
    const cart = nest(createEntity('Cart'), placed);
    const scene = sceneWith([cart, placed]);

    expect(typesAdding(registries, 'rigidbody', cart, scene)).toEqual(['rigidbody', 'collider']);
    expect(typesAdding(registries, 'rigidbody', cart, expandPrefabs(registries, scene, prefabs).scene)).toEqual(['rigidbody']);
  });
});

/*
 * The module is a folder and a line in each root. Taking both away costs a
 * project nothing: its bodies, the shapes they touch with and the joints that
 * hold them are still in its scenes, and the next save writes them back.
 */
describe('a scene with bodies, in a build without the module', () => {
  it('opens with them as components of types it does not define, and is written back unchanged', () => {
    const frame = withCollider('Frame');
    const door = createEntity('Door', [
      { ...rigidbodyType.create(), mass: 12 },
      { ...colliderType.create(), materialId: fixedId('asset', 'ice') },
      { ...jointType.create(), connectedEntity: frame.entity.id },
    ]);
    const text = serializeScene(registries, sceneWith([createEntity('Cube'), frame, door]));
    const kernel = kernelRegistries();
    const scene = unwrap(decodeScene(kernel, text), 'Scene file');

    expect([...unknownComponentTypes(scene)].sort()).toEqual(['collider', 'joint', 'rigidbody']);
    expect(serializeScene(kernel, scene)).toBe(text);
  });
});
