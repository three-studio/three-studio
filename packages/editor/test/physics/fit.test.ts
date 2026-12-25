import {
  colliderType,
  componentsOf,
  createColliderShape,
  createEmptyScene,
  createEntity,
  createMeshEntity,
  noOverrides,
  type ColliderComponent,
  type ComponentId,
  type EntityId,
  type EntityTemplate,
} from '@three-studio/core';
import { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '@three-studio/runtime/assets/AssetResolver';
import { SceneBinder } from '@three-studio/runtime/SceneBinder';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { CameraClaims } from '@three-studio/runtime/world/cameras';
import { SunService } from '@three-studio/runtime/world/sun';
import { beforeEach, describe, expect, it } from 'vitest';
import { addEntity } from '../../src/commands/sceneCommands';
import { fitColliderToMesh } from '../../src/components/collider/fit';
import { createNotificationsService } from '../../src/services/notifications';
import { testServices } from '../services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
/** The window's services, its documents loaded afresh before each test. */
const services = testServices({ registries });
const { documents } = services;
const scene = () => documents.content();
/** Toasts nobody reads: the test that reads one makes its own. */
const quiet = () => createNotificationsService();

beforeEach(() => {
  documents.load(createEmptyScene());
});

describe('fitting a collider to its mesh', () => {
  /** A binder holding the meshes as the edit view draws them, synced to the document. */
  function drawnBinder(): SceneBinder {
    const binder = new SceneBinder({
      time: new StudioTime(),
      cameras: new CameraClaims(),
      sun: new SunService(),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    binder.sync(documents.expanded().scene);
    return binder;
  }

  /** A Sphere of radius 1 whose Sphere collider is still 0.5, a sensor gripping at 0.2. */
  function grownSphere(): { template: EntityTemplate; colliderId: ComponentId } {
    const template = createMeshEntity('sphere');
    const [mesh] = template.components;
    if (mesh?.type !== 'mesh' || mesh.geometry.kind !== 'sphere') throw new Error('no sphere');
    mesh.geometry = { ...mesh.geometry, radius: 1 };
    const collider: ColliderComponent = {
      ...colliderType.create(),
      shape: createColliderShape('sphere'),
      isSensor: true,
    };
    collider.material.friction = 0.2;
    template.components.push(collider);
    return { template, colliderId: collider.id };
  }

  const colliderOf = (entityId: EntityId, componentId: ComponentId): ColliderComponent => {
    const found = componentsOf(registries, scene(), entityId).find((c) => c.id === componentId);
    if (found?.type !== 'collider') throw new Error('no collider');
    return found;
  };

  it('fits a Sphere collider to its mesh and keeps everything else, in one undo step', () => {
    const { template, colliderId } = grownSphere();
    const entityId = addEntity(documents, template);

    fitColliderToMesh(registries, { documents, notifications: quiet() }, entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    if (fitted.shape.kind !== 'sphere') throw new Error('not a sphere');
    expect(Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
    fitted.shape.center.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-6));
    expect(fitted.isSensor).toBe(true);
    expect(fitted.material.friction).toBe(0.2);

    documents.undo();
    const before = colliderOf(entityId, colliderId);
    expect(before.shape.kind === 'sphere' && before.shape.radius).toBe(0.5);
  });

  it('fits its own entity’s meshes, never its children’s', () => {
    const { template, colliderId } = grownSphere();
    const above = createMeshEntity('box');
    above.entity.transform.position = [0, 3, 0];
    const entityId = addEntity(documents, template);
    addEntity(documents, above, entityId);

    fitColliderToMesh(registries, { documents, notifications: quiet() }, entityId, colliderId, drawnBinder());

    const fitted = colliderOf(entityId, colliderId);
    expect(fitted.shape.kind === 'sphere' && Math.abs(fitted.shape.radius - 1)).toBeLessThan(1e-6);
  });

  it('says so, and writes nothing, when the entity draws no mesh of its own', () => {
    const collider = colliderType.create();
    const entityId = addEntity(documents, createEntity('Shelf', [collider]));
    const { revision } = documents.store.getState().scene;

    const notifications = createNotificationsService();
    fitColliderToMesh(registries, { documents, notifications }, entityId, collider.id, drawnBinder());

    expect(documents.store.getState().scene.revision).toBe(revision);
    const warnings = notifications.store.getState().toasts.filter((toast) => toast.kind === 'warning');
    expect(warnings).toHaveLength(1);
    expect(`${warnings[0]?.title} ${warnings[0]?.description}`).toContain('"Shelf"');
  });
});
