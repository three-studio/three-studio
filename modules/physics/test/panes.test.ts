import {
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createEmptyScene,
  createEntity,
  findComponent,
  fixedId,
  type AssetId,
  type ComponentDoc,
  type EntityId,
} from '@three-studio/core';
import {
  colliderType,
  createColliderShape,
  createDefaultLayer,
  createJointMotion,
  createPhysicsMaterial,
  jointType,
  physicsMaterialKind,
  rigidbodyType,
  type ColliderComponent,
  type ColliderShapeKind,
  type JointKind,
} from '@three-studio/physics/core';
import { createCamera } from '@three-studio/render3d/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import type { FieldSpec } from '../../../packages/editor/src/inspector/fields';
import { paneEntriesFor } from '../../../packages/editor/src/inspector/panes';
import { isAction, type ActionSpec } from '../../../packages/editor/src/inspector/schema';
import { panesIn } from '../../../packages/editor/test/panes';
import { seed, seedDocuments, testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });
const { rows, shown, tunable, row } = panesIn(registries, services);

/*
 * The panes of a body, a collider and a joint, derived from their fields, row
 * for row what each was when written by hand; then what a collider's adds to its
 * own: the project's layers, a fit to the mesh, and its material's two actions.
 *
 * One change, the format's: a rigid body's locks are named axes, so their rows
 * are read at `x`, `y`, `z` where they were read at `0`, `1`, `2`.
 */

/** A physics material's combine rules, as the pane offers them. */
const RULES = [
  { value: 'average', label: 'Average' },
  { value: 'min', label: 'Minimum' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'max', label: 'Maximum' },
];

const collider = (kind: ColliderShapeKind): ColliderComponent => ({ ...colliderType.create(), shape: createColliderShape(kind) });

describe('the rigid body\'s pane', () => {
  const LOCKS = ['Lock position X', 'Lock position Y', 'Lock position Z', 'Lock rotation X', 'Lock rotation Y', 'Lock rotation Z'];

  it('is what was written by hand, its locks read by axis', () => {
    expect(rows(rigidbodyType.create())).toEqual([
      { path: ['bodyType'], label: 'Type', type: 'enum', options: [{ value: 'dynamic', label: 'Dynamic' }, { value: 'fixed', label: 'Fixed' }, { value: 'kinematicPosition', label: 'Kinematic' }] },
      { path: ['mass'], label: 'Mass', type: 'number', min: 0.001, step: 0.1 },
      { path: ['linearDamping'], label: 'Linear damping', type: 'number', min: 0, max: 10, step: 0.01 },
      { path: ['angularDamping'], label: 'Angular damping', type: 'number', min: 0, max: 10, step: 0.01 },
      { path: ['gravityScale'], label: 'Gravity scale', type: 'number', min: -5, max: 5, step: 0.1 },
      { path: ['ccd'], label: 'Continuous detection' },
      { path: ['interpolate'], label: 'Interpolate' },
      { path: ['lockPosition', 'x'], label: 'Lock position X' },
      { path: ['lockPosition', 'y'], label: 'Lock position Y' },
      { path: ['lockPosition', 'z'], label: 'Lock position Z' },
      { path: ['lockRotation', 'x'], label: 'Lock rotation X' },
      { path: ['lockRotation', 'y'], label: 'Lock rotation Y' },
      { path: ['lockRotation', 'z'], label: 'Lock rotation Z' },
    ]);
  });

  it.each([
    ['dynamic', ['Interpolate', ...LOCKS]],
    ['fixed', []],
    ['kinematicPosition', []],
  ] as const)('shows for a %s body the rows only the solver reads: %j', (bodyType, solver) => {
    expect(shown({ ...rigidbodyType.create(), bodyType })).toEqual([
      'Type',
      'Mass',
      'Linear damping',
      'Angular damping',
      'Gravity scale',
      'Continuous detection',
      ...solver,
    ]);
  });

  it('tunes the running game during Play, every row of it, as it did', () => {
    const { rows, tunable: tuning } = tunable(rigidbodyType.create());
    expect(rows).toBeGreaterThan(0);
    expect(tuning).toBe(rows);
    expect(tunable(createCamera())).toMatchObject({ tunable: 0 });
  });
});

describe('the collider\'s pane', () => {
  const MATERIAL_ROWS = [
    { path: ['material', 'friction'], label: 'Friction', type: 'number', min: 0, max: 2, step: 0.01 },
    { path: ['material', 'frictionCombine'], label: 'Friction combine', type: 'enum', options: RULES },
    { path: ['material', 'restitution'], label: 'Bounciness', type: 'number', min: 0, max: 1, step: 0.01 },
    { path: ['material', 'restitutionCombine'], label: 'Bounce combine', type: 'enum', options: RULES },
  ];
  const SHAPE_ROWS: Record<ColliderShapeKind, unknown[]> = {
    box: [
      { path: ['shape', 'size'], label: 'Size', type: 'vec3', min: 0.01, step: 0.1 },
      { path: ['shape', 'rounding'], label: 'Rounding', type: 'number', min: 0, step: 0.01 },
      { path: ['shape', 'center'], label: 'Center', type: 'vec3', step: 0.05 },
      { path: ['shape', 'rotation'], label: 'Rotation', type: 'vec3', step: 1 },
    ],
    sphere: [
      { path: ['shape', 'radius'], label: 'Radius', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'center'], label: 'Center', type: 'vec3', step: 0.05 },
    ],
    capsule: [
      { path: ['shape', 'radius'], label: 'Radius', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'height'], label: 'Height', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'center'], label: 'Center', type: 'vec3', step: 0.05 },
      { path: ['shape', 'rotation'], label: 'Rotation', type: 'vec3', step: 1 },
    ],
    cylinder: [
      { path: ['shape', 'radius'], label: 'Radius', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'height'], label: 'Height', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'rounding'], label: 'Rounding', type: 'number', min: 0, step: 0.01 },
      { path: ['shape', 'center'], label: 'Center', type: 'vec3', step: 0.05 },
      { path: ['shape', 'rotation'], label: 'Rotation', type: 'vec3', step: 1 },
    ],
    cone: [
      { path: ['shape', 'radius'], label: 'Radius', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'height'], label: 'Height', type: 'number', min: 0.01, step: 0.05 },
      { path: ['shape', 'rounding'], label: 'Rounding', type: 'number', min: 0, step: 0.01 },
      { path: ['shape', 'center'], label: 'Center', type: 'vec3', step: 0.05 },
      { path: ['shape', 'rotation'], label: 'Rotation', type: 'vec3', step: 1 },
    ],
    mesh: [
      {
        path: ['shape', 'build'],
        label: 'Build',
        type: 'enum',
        options: [{ value: 'triangles', label: 'Triangles' }, { value: 'hull', label: 'Convex hull' }, { value: 'parts', label: 'Convex parts' }],
      },
    ],
  };
  it.each(Object.entries(SHAPE_ROWS))('is, for a %s, what was written by hand, keyed by its shape', (kind, shape) => {
    expect(rows(collider(shapeKindOf(kind)))).toEqual([
      {
        path: ['shape'],
        label: 'Shape',
        type: 'enum',
        options: [
          { value: 'box', label: 'Box' },
          { value: 'sphere', label: 'Sphere' },
          { value: 'capsule', label: 'Capsule' },
          { value: 'cylinder', label: 'Cylinder' },
          { value: 'cone', label: 'Cone' },
          { value: 'mesh', label: 'Mesh' },
        ],
      },
      ...shape,
      { kind: 'action', title: 'Fit to Mesh' },
      { path: ['isSensor'], label: 'Is sensor' },
      { path: ['layer'], label: 'Layer' },
      { kind: 'separator' },
      { params: { view: 'asset', assetKind: 'physicsMaterial', emptyLabel: 'Embedded' }, path: ['materialId'], label: 'Material' },
      { kind: 'action', title: 'Save as Asset…' },
      { kind: 'action', title: 'Make Unique' },
      ...MATERIAL_ROWS,
    ]);
    // Then the project's layers, which its Layer row lists: a new project's here.
    expect(paneEntriesFor(registries, services, collider(shapeKindOf(kind))).key).toBe(`collider:${kind}:default:Default`);
  });

  const AFTER = ['Is sensor', 'Layer', '—', 'Material'];
  const PHYSICS = ['Friction', 'Friction combine', 'Bounciness', 'Bounce combine'];

  it('fits a shape to its mesh but a mesh, and saves or unlinks its material by whether it is shared', () => {
    expect(shown(collider('sphere'))).toEqual(['Shape', 'Radius', 'Center', 'Fit to Mesh', ...AFTER, 'Save as Asset…', ...PHYSICS]);
    expect(shown(collider('mesh'))).toEqual(['Shape', 'Build', ...AFTER, 'Save as Asset…', ...PHYSICS]);
    expect(shown({ ...collider('sphere'), materialId: fixedId('asset', 'ice') })).toEqual([
      'Shape',
      'Radius',
      'Center',
      'Fit to Mesh',
      ...AFTER,
      'Make Unique',
      ...PHYSICS,
    ]);
  });

  it('writes another shape whole, at its own defaults, as one value', () => {
    const shape = row(collider('box'), 'shape');

    expect(shape.toModel?.(createColliderShape('box'))).toBe('box');
    expect(shape.fromModel?.('sphere')).toEqual(createColliderShape('sphere'));
  });

  it('shows its rotation in degrees, offers the project\'s layers, and tunes the running game', () => {
    const rotation = row(collider('box'), 'shape.rotation');

    expect(rotation.toModel?.([Math.PI, 0, Math.PI / 2])).toEqual({ x: 180, y: 0, z: 90 });
    expect(row(collider('box'), 'layer').optionsProvider?.(createEmptyScene())).toEqual({ Default: 'default' });
    const { rows, tunable: tuning } = tunable(collider('box'));
    expect(tuning).toBe(rows);
  });
});

function shapeKindOf(kind: string): ColliderShapeKind {
  const kinds: readonly ColliderShapeKind[] = ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'mesh'];
  return assertDefined(kinds.find((known) => known === kind), `the shape ${kind}`);
}

describe('the collider\'s layer', () => {
  /** The project open in the window, holding these layers beside the default one. */
  const projectWith = (...layers: { id: string; name: string }[]): void => {
    const settings = { 'physics.layers': [createDefaultLayer(), ...layers.map((layer) => ({ ...layer, ignores: [] }))] };
    seed(services.project.store, {
      project: {
        version: PROJECT_FORMAT_VERSION,
        name: 'Layers',
        engineVersion: '0.6.0',
        startScene: fixedId('scene', 'scene-1'),
        settings,
      },
    });
    services.settings.adoptProject(settings);
  };

  it("lists the project's layers by name in its Layer row", () => {
    const row = paneEntriesFor(registries, services, collider('box')).entries.find(
      (entry): entry is FieldSpec => 'path' in entry && entry.path.join('.') === 'layer',
    );
    if (!row) throw new Error('no Layer row');

    projectWith({ id: 'p1', name: 'Player' });
    expect(row.optionsProvider?.(createEmptyScene())).toEqual({ Default: 'default', Player: 'p1' });

    // A project with no layers of its own: Default alone.
    projectWith();
    expect(row.optionsProvider?.(createEmptyScene())).toEqual({ Default: 'default' });
  });

  it('is keyed by those layers: one renamed is another list, which the Inspector builds again', () => {
    const keyed = () => paneEntriesFor(registries, services, collider('box')).key;

    expect(keyed()).toBe('collider:box:default:Default');
    projectWith({ id: 'p1', name: 'Player' });
    expect(keyed()).toBe('collider:box:default:Default|p1:Player');
    projectWith({ id: 'p1', name: 'Hero' });
    expect(keyed()).toBe('collider:box:default:Default|p1:Hero');

    seed(services.project.store, { project: null });
  });
});

describe('the collider’s two actions', () => {
  const ICE = fixedId('asset', 'ice');
  const NEW = fixedId('asset', 'new-physics-material');
  const ice = { ...createPhysicsMaterial(), friction: 0.05 };
  const created = vi.spyOn(services.assets, 'createDocument').mockImplementation(async () => NEW);

  beforeEach(() => {
    seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, ice]]));
    services.dialogs.cancel();
  });

  /** A Cube with one Collider, linking `materialId`. */
  function cubeLinking(materialId: AssetId | null): EntityId {
    const cube = createEntity('Cube', [{ ...colliderType.create(), materialId }]);
    services.documents.load(sceneWith([cube]));
    return cube.entity.id;
  }

  const colliderOf = (entityId: EntityId): ColliderComponent =>
    assertDefined(findComponent(services.documents.content(), entityId, 'collider'), 'its collider');

  const run = (entityId: EntityId, title: string): void => {
    const component = colliderOf(entityId);
    const action = paneEntriesFor(registries, services, component).entries.find(
      (entry): entry is ActionSpec => isAction(entry) && entry.title === title,
    );
    if (!action) throw new Error(`no ${title} action`);
    action.run({ registries, services, entityId, componentId: component.id, component });
  };

  it('Save as Asset… links a collider to a new physics material of its own values; Make Unique copies them back and unlinks', async () => {
    const cube = cubeLinking(null);
    const own = colliderOf(cube).material;

    run(cube, 'Save as Asset…');
    await vi.waitFor(() => expect(services.dialogs.store.getState().prompt).not.toBeNull());
    expect(services.dialogs.store.getState().prompt?.defaultValue).toBe('Cube Physics Material');
    services.dialogs.submit('Ice');
    await vi.waitFor(() => expect(colliderOf(cube).materialId).toBe(NEW));
    expect(created).toHaveBeenCalledWith(physicsMaterialKind, 'Ice', own, expect.anything());

    // The table as a refresh leaves it, the asset holding Ice's values.
    seedDocuments(
      services.assets,
      physicsMaterialKind,
      new Map([
        [ICE, ice],
        [NEW, ice],
      ]),
    );
    run(cube, 'Make Unique');

    expect(colliderOf(cube).material).toEqual(ice);
    expect(colliderOf(cube).materialId).toBeNull();
  });
});

describe('the joint\'s pane', () => {
  /** The rows every joint shows after its kind's: D44 put a kind's rows right under Type. */
  const AROUND = [
    { path: ['connectedEntity'], label: 'Connected body', type: 'entity' },
    { path: ['anchor'], label: 'Anchor', type: 'vec3', step: 0.01 },
    { path: ['enableCollision'], label: 'Enable collision' },
  ];
  const TYPE = {
    path: ['motion'],
    label: 'Type',
    type: 'enum',
    options: [{ value: 'fixed', label: 'Fixed' }, { value: 'hinge', label: 'Hinge' }, { value: 'slider', label: 'Slider' }, { value: 'spring', label: 'Spring' }],
  };
  const MOVING = (min: number | null, step: number, force: string): unknown[] => [
    { path: ['motion', 'axis'], label: 'Axis', type: 'vec3', step: 0.1 },
    { path: ['motion', 'limits', 'enabled'], label: 'Limits' },
    { path: ['motion', 'limits', 'min'], label: 'Min', type: 'number', ...(min === null ? {} : { min }), step },
    { path: ['motion', 'limits', 'max'], label: 'Max', type: 'number', ...(min === null ? {} : { min }), step },
    { path: ['motion', 'motor', 'enabled'], label: 'Motor' },
    { path: ['motion', 'motor', 'speed'], label: 'Speed', type: 'number', step },
    { path: ['motion', 'motor', 'maxForce'], label: force, type: 'number', min: 0, step: 10 },
  ];
  const joint = (kind: JointKind): ComponentDoc => ({ ...jointType.create(), motion: createJointMotion(kind) });

  it.each([
    ['fixed', []],
    ['hinge', MOVING(null, 1, 'Max torque')],
    ['slider', MOVING(null, 0.1, 'Max force')],
    [
      'spring',
      [
        { path: ['motion', 'stiffness'], label: 'Stiffness', type: 'number', min: 0, step: 1 },
        { path: ['motion', 'damping'], label: 'Damping', type: 'number', min: 0, step: 0.1 },
      ],
    ],
  ] satisfies [JointKind, unknown[]][])('is, for a %s, what was written by hand, its rows under Type', (kind, own) => {
    expect(rows(joint(kind))).toEqual([TYPE, ...own, ...AROUND]);
    expect(paneEntriesFor(registries, services, joint(kind)).key).toBe(`joint:${kind}`);
  });

  it('shows the limits and the motor\'s settings while each is on', () => {
    const on = (kind: 'hinge' | 'slider'): ComponentDoc => {
      const motion = createJointMotion(kind);
      return { ...jointType.create(), motion: { ...motion, limits: { ...motion.limits, enabled: true }, motor: { ...motion.motor, enabled: true } } };
    };

    expect(shown(joint('hinge'))).toEqual(['Type', 'Axis', 'Limits', 'Motor', 'Connected body', 'Anchor', 'Enable collision']);
    expect(shown(on('hinge'))).toEqual([
      'Type',
      'Axis',
      'Limits',
      'Min',
      'Max',
      'Motor',
      'Speed',
      'Max torque',
      'Connected body',
      'Anchor',
      'Enable collision',
    ]);
    expect(shown(on('slider'))).toContain('Max force');
  });

  it('writes another kind whole, at its defaults; shows a hinge\'s angles in degrees; joins the World by default', () => {
    const type = row(joint('hinge'), 'motion');

    expect(type.fromModel?.('spring')).toEqual(createJointMotion('spring'));
    expect(row(joint('hinge'), 'motion.limits.min').toModel?.(-Math.PI / 2)).toBeCloseTo(-90);
    expect(row(joint('hinge'), 'motion.motor.speed').fromModel?.(90)).toBeCloseTo(Math.PI / 2);
    expect(row(joint('slider'), 'motion.limits.min').toModel).toBeUndefined();
    expect(row(joint('hinge'), 'connectedEntity').optionsProvider?.(createEmptyScene())).toMatchObject({ World: '' });
    const { rows, tunable: tuning } = tunable(joint('hinge'));
    expect(tuning).toBe(rows);
  });
});

describe('the rows that tune', () => {
  it('are every row of the Rigid Body’s, the Collider’s and the Joint’s panes, read from their fields, and no other type’s', () => {
    const byType = registries.components.values().map((definition) => {
      const rows = paneEntriesFor(registries, services, definition.create()).entries.flatMap((entry) => ('path' in entry ? [entry] : []));
      return { type: definition.id, rows: rows.length, tunable: rows.filter((row) => row.tunable === true).length };
    });

    expect(byType.filter(({ tunable }) => tunable > 0).map(({ type }) => type).sort()).toEqual(['collider', 'joint', 'rigidbody']);
    for (const { type, rows, tunable } of byType) {
      if (tunable > 0) expect({ type, tunable }).toEqual({ type, tunable: rows });
    }
  });
});
