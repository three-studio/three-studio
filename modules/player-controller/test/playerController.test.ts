import {
  assertDefined,
  componentAssets,
  createEntity,
  decodeScene,
  findComponent,
  fixedId,
  serializeScene,
  unknownComponentTypes,
  unwrap,
} from '@three-studio/core';
import { playerControllerType, type PlayerControllerComponent } from '@three-studio/player-controller/core';
import { createMeshEntity, createModelEntity } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { adding, one, sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries, kernelRegistries } from './registries';

/*
 * What a player controller is, and what it brings with it: a body it moves, and
 * a collider to stand in.
 */

const registries = gameRegistries();

describe('a player controller', () => {
  it('starts as its factory made it, at version 1', () => {
    expect(playerControllerType.create()).toEqual({
      id: expect.any(String),
      type: 'playerController',
      mode: 'fps',
      moveSpeed: 6,
      sprintMultiplier: 1.8,
      jumpHeight: 1.2,
      maxSlope: (50 * Math.PI) / 180,
      stepHeight: 0.4,
      mouseSensitivity: 0.0022,
      eyeHeight: 1.6,
      cameraDistance: 5,
      fov: 70,
      touchControls: 'auto',
      touchLookSpeed: 2.5,
    });
    expect(playerControllerType.version).toBe(1);
  });

  const hero: PlayerControllerComponent = { ...playerControllerType.create(), mode: 'tps', maxSlope: 0.5, touchControls: 'never', cameraDistance: 9 };

  it('comes back from a file equal, and names no asset', () => {
    const template = createEntity('Hero', [hero]);
    const json = serializeScene(registries, sceneWith([template]));

    expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), template.entity.id, 'playerController')).toEqual(hero);
    expect(componentAssets(registries, hero)).toEqual([]);
  });

  it('is refused for touch controls it does not have, naming where', () => {
    const template = createEntity('Hero', [hero]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));
    assertDefined(file.components.playerController[template.entity.id][hero.id], 'the stored player').touchControls = 'sometimes';

    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(
      `components.playerController.${template.entity.id}.${hero.id}.touchControls: expected one of "auto", "always", "never"`,
    );
  });
});

describe('the companions a player controller brings', () => {
  it('brings a person-sized capsule and a kinematic body to an entity with nothing to measure', () => {
    const components = adding(registries, 'playerController', createEntity('Player'));

    expect(components?.map((component) => component.type)).toEqual(['playerController', 'collider', 'rigidbody']);
    // 1.70 m standing, which the controller's eye height is chosen against.
    expect(one(components, 'collider')).toMatchObject({ shape: { kind: 'capsule', radius: 0.3, height: 1.7 } });
    // Moved by the controller, not by forces, which would fight the input.
    expect(one(components, 'rigidbody')).toMatchObject({ bodyType: 'kinematicPosition' });
  });

  it('keeps the shape guessed from a mesh or a model the author can see', () => {
    expect(one(adding(registries, 'playerController', createMeshEntity('sphere')), 'collider')).toMatchObject({
      shape: { kind: 'sphere', radius: 0.5 },
    });
    const model = createModelEntity(fixedId('asset', 'hero'), 'Hero');
    expect(one(adding(registries, 'playerController', model), 'collider')).toMatchObject({
      shape: { kind: 'mesh', build: 'triangles' },
    });
  });
});

/*
 * The module is a folder and a line in each root. Taking both away costs a
 * project nothing: the player is still in its scene, on a body and a collider
 * the build knows, and the next save writes it back.
 */
describe('a scene with a player, in a build without the module', () => {
  it('opens with it as a component of a type it does not define, and is written back unchanged', () => {
    const hero = createEntity('Hero', [{ ...playerControllerType.create(), mode: 'tps' }]);
    const text = serializeScene(registries, sceneWith([createEntity('Cube'), hero]));
    const kernel = kernelRegistries();
    const scene = unwrap(decodeScene(kernel, text), 'Scene file');

    expect([...unknownComponentTypes(scene)]).toEqual(['playerController']);
    expect(serializeScene(kernel, scene)).toBe(text);
  });
});
