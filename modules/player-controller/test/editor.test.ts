import {
  createEmptyScene,
  createEntity,
  createMeshEntity,
  findComponent,
} from '@three-studio/core';
import { playerControllerType } from '@three-studio/player-controller/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addComponentWithDependencies, addEntity } from '../../../packages/editor/src/commands/sceneCommands';
import { panesIn } from '../../../packages/editor/test/panes';
import { testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
/** The window's services, its documents loaded afresh before each test. */
const services = testServices({ registries });
const { documents } = services;
const scene = () => documents.content();
const { rows, shown, row } = panesIn(registries, services);

beforeEach(() => documents.load(createEmptyScene()));

describe('a player controller among the types the editor knows', () => {
  it('stands where it did, after the prefab and before the water, under its name, and draws nothing', () => {
    const types = registries.components.values().map(({ id, label }) => [id, label]);
    const at = types.findIndex(([id]) => id === 'playerController');

    expect(types.slice(at - 1, at + 2)).toEqual([
      ['prefabInstance', 'Prefab'],
      ['playerController', 'Player Controller'],
      ['water', 'Water'],
    ]);
    expect(registries.overlays.get('playerController')).toMatchObject({ drawsGeometry: false, marker: null, helper: null });
  });
});

describe('the player controller\'s pane', () => {
  it('is what was written by hand', () => {
    expect(rows(playerControllerType.create())).toEqual([
      { path: ['mode'], label: 'Mode', type: 'enum', options: [{ value: 'fps', label: 'FPS' }, { value: 'tps', label: 'TPS' }, { value: 'fly', label: 'Fly' }] },
      { path: ['moveSpeed'], label: 'Move speed', type: 'number', min: 0.1, max: 40, step: 0.1 },
      { path: ['sprintMultiplier'], label: 'Sprint ×', type: 'number', min: 1, max: 5, step: 0.1 },
      { path: ['jumpHeight'], label: 'Jump height', type: 'number', min: 0, max: 10, step: 0.1 },
      { path: ['maxSlope'], label: 'Max slope', type: 'number', min: 0, max: 89, step: 1 },
      { path: ['stepHeight'], label: 'Step height', type: 'number', min: 0, max: 2, step: 0.05 },
      { path: ['mouseSensitivity'], label: 'Mouse sensitivity', type: 'number', min: 0.0002, max: 0.01, step: 0.0001 },
      { path: ['eyeHeight'], label: 'Eye height (from feet)', type: 'number', min: 0, max: 4, step: 0.05 },
      { path: ['cameraDistance'], label: 'Camera distance', type: 'number', min: 0.5, max: 25, step: 0.1 },
      { path: ['fov'], label: 'Field of view', type: 'number', min: 30, max: 120, step: 1 },
      { path: ['touchControls'], label: 'Touch controls', type: 'enum', options: [{ value: 'auto', label: 'On first touch' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }] },
      { path: ['touchLookSpeed'], label: 'Touch look speed', type: 'number', min: 0.5, max: 8, step: 0.1 },
    ]);
  });

  const ALWAYS = ['Mode', 'Move speed', 'Sprint ×', 'Jump height'];
  const WALKING = ['Max slope', 'Step height'];
  const LOOKING = ['Mouse sensitivity', 'Eye height (from feet)'];

  it.each([
    ['fps', 'auto', [...ALWAYS, ...WALKING, ...LOOKING, 'Field of view', 'Touch controls', 'Touch look speed']],
    ['fps', 'never', [...ALWAYS, ...WALKING, ...LOOKING, 'Field of view', 'Touch controls']],
    ['tps', 'auto', [...ALWAYS, ...WALKING, ...LOOKING, 'Camera distance', 'Field of view', 'Touch controls', 'Touch look speed']],
    ['tps', 'never', [...ALWAYS, ...WALKING, ...LOOKING, 'Camera distance', 'Field of view', 'Touch controls']],
    ['fly', 'auto', [...ALWAYS, ...LOOKING, 'Field of view', 'Touch controls', 'Touch look speed']],
    ['fly', 'never', [...ALWAYS, ...LOOKING, 'Field of view', 'Touch controls']],
  ] as const)('shows in %s mode, touch controls %s, the rows it did', (mode, touchControls, labels) => {
    expect(shown({ ...playerControllerType.create(), mode, touchControls })).toEqual(labels);
  });

  it('shows the max slope in degrees, and stores it in radians', () => {
    const slope = row(playerControllerType.create(), 'maxSlope');

    expect(slope.toModel?.(Math.PI / 4)).toBeCloseTo(45);
    expect(slope.fromModel?.(30)).toBeCloseTo(Math.PI / 6);
  });
});

/*
 * Adding a player controller brings a collider and a body with it, and what
 * those two come out as is the difference between a character and a curiosity.
 *
 * The defect this pins: the companion collider was whatever
 * `createColliderFor` returns with nothing to measure — a 1 m box, centred on
 * the origin because that is where physics centres a shape. Paired with an eye
 * height of 1.7 it put the camera at 2.2 m above the floor on a character one
 * metre tall, and nothing in the Inspector accounted for the difference.
 */
describe('the companions a player controller brings', () => {
  it('shapes a bare entity into a person rather than a metre cube', () => {
    const empty = createEntity('Player');
    addEntity(documents, empty);

    addComponentWithDependencies(documents, registries, empty.entity.id, 'playerController');

    const collider = findComponent(scene(), empty.entity.id, 'collider');
    // 1.70 m standing, so the origin sits 0.85 m up and the 1.6 m default eye
    // height lands where an eye belongs.
    expect(collider).toMatchObject({ shape: { kind: 'capsule', radius: 0.3, height: 1.7 } });

    const player = findComponent(scene(), empty.entity.id, 'playerController');
    expect(player?.eyeHeight).toBe(1.6);
    expect(player?.fov).toBe(70);
    // Nothing is drawn until somebody touches the screen, so a desktop build
    // is exactly what it always was and a phone gets sticks without a setting.
    expect(player?.touchControls).toBe('auto');
  });

  it('keeps the shape guessed from a mesh the author can see', () => {
    // A player built on a sphere is unusual, and it is still the author's
    // sphere: a guess measured against something on screen beats a default.
    const ball = createMeshEntity('sphere');
    addEntity(documents, ball);

    addComponentWithDependencies(documents, registries, ball.entity.id, 'playerController');

    expect(findComponent(scene(), ball.entity.id, 'collider')).toMatchObject({
      shape: { kind: 'sphere' },
    });
  });

  it('still gives the body a kinematic type', () => {
    // Unchanged, and asserted beside the new rule because both live in the same
    // loop: a character is moved by the controller, so forces must not fight it.
    const empty = createEntity('Player');
    addEntity(documents, empty);

    addComponentWithDependencies(documents, registries, empty.entity.id, 'playerController');

    expect(findComponent(scene(), empty.entity.id, 'rigidbody')).toMatchObject({
      bodyType: 'kinematicPosition',
    });
  });
});
