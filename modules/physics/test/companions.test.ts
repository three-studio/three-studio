import {
  componentsOf,
  createEmptyScene,
  createEntity,
  createPrefabInstance,
  findComponent,
  fixedId,
  prefabKind,
  type EntityId,
} from '@three-studio/core';
import { colliderType, rigidbodyType } from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { prefabWith } from '../../../packages/core/test/fixtures';
import { addComponentWithDependencies, addEntity } from '../../../packages/editor/src/commands/sceneCommands';
import { seedDocuments, testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
/** The window's services, its documents loaded afresh before each test. */
const services = testServices({ registries });
const { documents } = services;
const scene = () => documents.content();

beforeEach(() => {
  documents.load(createEmptyScene());
  seedDocuments(services.assets, prefabKind, new Map());
});

/*
 * A Rigid Body brings a Collider so that it does not pass through the world, and
 * a body whose colliders are on its children has one already: it rides them.
 */
describe('the companions a rigid body brings', () => {
  /** An empty entity "Cart", in the document, with these under it. */
  function cartOver(...children: ReturnType<typeof createEntity>[]): EntityId {
    const cart = addEntity(documents, createEntity('Cart'));
    for (const child of children) addEntity(documents, child, cart);
    return cart;
  }

  const withCollider = () => {
    const wheel = createMeshEntity('sphere');
    wheel.components.push(colliderType.create());
    return wheel;
  };

  it('brings no Collider to an entity whose children carry them', () => {
    const cart = cartOver(withCollider(), withCollider());

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody']);
  });

  it('still brings one to an entity with nothing to collide with', () => {
    const cart = cartOver(createMeshEntity('sphere'));

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('counts no child that has a body of its own', () => {
    const trailer = withCollider();
    trailer.components.push(rigidbodyType.create());
    const cart = cartOver(trailer);

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'collider']);
  });

  it('sees the colliders inside a prefab placed under it', () => {
    const crate = withCollider();
    const CRATE = fixedId('asset', 'crate');
    seedDocuments(services.assets, prefabKind, new Map([[CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }]]));
    const cart = cartOver(createEntity('Crate', [createPrefabInstance(CRATE)]));

    addComponentWithDependencies(documents, registries, cart, 'rigidbody');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody']);
  });
});

/*
 * A Joint holds the body its entity moves with, so on an entity that moves with
 * none it brings a Rigid Body, as Unity's joints require one, and that body its
 * Collider.
 */
describe('the companions a joint brings', () => {
  it('brings a Rigid Body to a Cube, and that body its Collider', () => {
    const cube = addEntity(documents, createMeshEntity('box'));

    addComponentWithDependencies(documents, registries, cube, 'joint');

    expect(componentsOf(registries, scene(), cube).map((c) => c.type)).toEqual(['mesh', 'rigidbody', 'collider', 'joint']);
    expect(findComponent(scene(), cube, 'rigidbody')?.bodyType).toBe('dynamic');
  });

  it('brings none to a child of a body', () => {
    const door = createMeshEntity('box');
    door.components.push(rigidbodyType.create(), colliderType.create());
    const hinge = addEntity(documents, createEntity('Hinge'), addEntity(documents, door));

    addComponentWithDependencies(documents, registries, hinge, 'joint');

    expect(componentsOf(registries, scene(), hinge).map((c) => c.type)).toEqual(['joint']);
  });

  it('brings none to an entity that has a Rigid Body', () => {
    const cart = addEntity(documents, createEntity('Cart', [rigidbodyType.create()]));

    addComponentWithDependencies(documents, registries, cart, 'joint');

    expect(componentsOf(registries, scene(), cart).map((c) => c.type)).toEqual(['rigidbody', 'joint']);
  });
});
