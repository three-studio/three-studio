import { assertDefined, fixedId, type ComponentDoc } from '@three-studio/core';
import {
  createCamera,
  createLight,
  createMeshComponent,
  modelType,
  type GeometryKind,
  type LightComponent,
  type LightKind,
} from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { paneEntriesFor } from '../../../packages/editor/src/inspector/panes';
import { panesIn } from '../../../packages/editor/test/panes';
import { testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });
const { rows, shown, row, shape } = panesIn(registries, services);

/*
 * The panes of what draws a scene, derived, row for row what each type's pane
 * was when written by hand — labels, ranges, order, rules — and showing the
 * same rows for each kind or mode that changed them. Taken from the
 * hand-written panes before they went, through JSON, which keeps what a row
 * declares and drops its functions.
 */

describe('the camera\'s pane', () => {
  it('is what was written by hand', () => {
    expect(rows(createCamera())).toEqual([
      { path: ['projection'], label: 'Projection', type: 'enum', options: [{ value: 'perspective', label: 'Perspective' }, { value: 'orthographic', label: 'Orthographic' }] },
      { path: ['fov'], label: 'Field of view', type: 'number', min: 10, max: 130, step: 1 },
      { path: ['frustumSize'], label: 'Size', type: 'number', min: 0.1, step: 0.5 },
      { path: ['near'], label: 'Near', type: 'number', min: 0.001, step: 0.01 },
      { path: ['far'], label: 'Far', type: 'number', min: 1, step: 10 },
      { path: ['main'], label: 'Main camera' },
    ]);
  });

  it('shows the field of view for a perspective, the size for an orthographic', () => {
    expect(shown(createCamera('perspective'))).toEqual(['Projection', 'Field of view', 'Near', 'Far', 'Main camera']);
    expect(shown(createCamera('orthographic'))).toEqual(['Projection', 'Size', 'Near', 'Far', 'Main camera']);
  });
});

describe('the light\'s pane', () => {
  it('is what was written by hand: no row for its kind, and a rule before its shadow', () => {
    expect(rows(createLight('point'))).toEqual([
      { path: ['color'], label: 'Colour' },
      { path: ['intensity'], label: 'Intensity', type: 'number', min: 0, max: 50, step: 0.1 },
      { path: ['groundColor'], label: 'Ground colour' },
      { path: ['distance'], label: 'Range', type: 'number', min: 0, max: 200, step: 0.5 },
      { path: ['decay'], label: 'Decay', type: 'number', min: 0, max: 4, step: 0.1 },
      { path: ['angle'], label: 'Cone angle', type: 'number', min: 1, max: 89, step: 1 },
      { path: ['penumbra'], label: 'Penumbra', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['width'], label: 'Width', type: 'number', min: 0.01, max: 50, step: 0.05 },
      { path: ['height'], label: 'Height', type: 'number', min: 0.01, max: 50, step: 0.05 },
      { params: { view: 'asset', assetKind: 'texture' }, path: ['mapId'], label: 'Cookie' },
      { path: ['aspect'], label: 'Aspect (0 = image)', type: 'number', min: 0, max: 4, step: 0.01 },
      { path: ['castShadow'], label: 'Cast shadows' },
      { kind: 'separator' },
      { path: ['shadow', 'bias'], label: 'Bias', type: 'number', min: -0.01, max: 0.01, step: 0.0001 },
      { path: ['shadow', 'normalBias'], label: 'Normal bias', type: 'number', min: 0, max: 0.5, step: 0.001 },
      { path: ['shadow', 'radius'], label: 'Softness', type: 'number', min: 0, max: 25, step: 0.5 },
      { path: ['shadow', 'blurSamples'], label: 'Blur samples', type: 'number', min: 1, max: 32, step: 1 },
      { path: ['shadow', 'near'], label: 'Shadow near', type: 'number', min: 0.001, max: 10, step: 0.01 },
      { path: ['shadow', 'far'], label: 'Shadow far', type: 'number', min: 1, max: 2000, step: 10 },
      { path: ['shadow', 'orthoSize'], label: 'Shadow area', type: 'number', min: 1, max: 200, step: 1 },
      { path: ['shadow', 'focus'], label: 'Shadow focus', type: 'number', min: 0.1, max: 4, step: 0.05 },
    ]);
  });

  const SHADOW = ['Bias', 'Normal bias', 'Softness', 'Blur samples', 'Shadow near', 'Shadow far'];
  const REACH = ['Range', 'Decay'];
  const CONE = ['Cone angle', 'Penumbra'];

  it.each([
    ['ambient', [], []],
    ['hemisphere', ['Ground colour'], []],
    ['directional', ['Cast shadows'], ['Shadow area']],
    ['point', [...REACH, 'Cast shadows'], []],
    ['spot', [...REACH, ...CONE, 'Cast shadows'], ['Shadow focus']],
    ['rectArea', ['Width', 'Height'], []],
    ['projector', [...REACH, ...CONE, 'Cookie', 'Aspect (0 = image)', 'Cast shadows'], ['Shadow focus']],
  ] satisfies [LightKind, string[], string[]][])('shows for a %s light the rows of its kind, and its shadow while it casts one', (kind, own, shadow) => {
    expect(shown({ ...createLight(kind), castShadow: true })).toEqual(['Colour', 'Intensity', ...own, '—', ...SHADOW, ...shadow]);
    expect(shown({ ...createLight(kind), castShadow: false })).toEqual(['Colour', 'Intensity', ...own, '—']);
  });

  it('shows its cone in degrees, and stores it in radians', () => {
    const angle = row(createLight('spot'), 'angle');

    expect(angle.toModel?.(Math.PI / 6)).toBeCloseTo(30);
    expect(angle.fromModel?.(45)).toBeCloseTo(Math.PI / 4);
  });
});

describe('the camera\'s and the light\'s panes', () => {
  it('are derived: no pane is registered for them, and each is one list whatever it holds', () => {
    const types = ['camera', 'light'] as const;
    expect(types.map((type) => registries.panes.get(type))).toEqual(types.map(() => undefined));
    const keys = [createCamera(), createLight('point')].map((component) => paneEntriesFor(registries, services, component).key);
    expect(keys).toEqual(types);
  });
});

describe('the mesh\'s pane', () => {
  /** The material's rows, as `MATERIAL_FIELDS` wrote them. */
  const MATERIAL_ROWS = [
    { path: ['material', 'color'], label: 'Colour' },
    { path: ['material', 'roughness'], label: 'Roughness', type: 'number', min: 0, max: 1, step: 0.01 },
    { path: ['material', 'metalness'], label: 'Metalness', type: 'number', min: 0, max: 1, step: 0.01 },
    { path: ['material', 'emissive'], label: 'Emissive' },
    { path: ['material', 'emissiveIntensity'], label: 'Emissive power', type: 'number', min: 0, max: 20, step: 0.1 },
    { path: ['material', 'opacity'], label: 'Opacity', type: 'number', min: 0, max: 1, step: 0.01 },
    { path: ['material', 'transparent'], label: 'Transparent' },
    { path: ['material', 'wireframe'], label: 'Wireframe' },
    { path: ['material', 'side'], label: 'Side', type: 'enum', options: [{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }, { value: 'double', label: 'Double' }] },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'colorMapId'], label: 'Base colour map' },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'normalMapId'], label: 'Normal map' },
    { path: ['material', 'normalScale'], label: 'Normal strength', type: 'number', min: 0, max: 4, step: 0.05 },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'bumpMapId'], label: 'Bump map' },
    { path: ['material', 'bumpScale'], label: 'Bump strength', type: 'number', min: 0, max: 4, step: 0.05 },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'roughnessMapId'], label: 'Roughness map' },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'metalnessMapId'], label: 'Metalness map' },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'emissiveMapId'], label: 'Emissive map' },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'aoMapId'], label: 'Occlusion map' },
    { path: ['material', 'aoIntensity'], label: 'Occlusion strength', type: 'number', min: 0, max: 1, step: 0.01 },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'alphaMapId'], label: 'Alpha map' },
    { params: { view: 'asset', assetKind: 'texture' }, path: ['material', 'displacementMapId'], label: 'Displacement map' },
    { path: ['material', 'displacementScale'], label: 'Displacement', type: 'number', min: -2, max: 2, step: 0.01 },
    { path: ['material', 'displacementBias'], label: 'Displacement bias', type: 'number', min: -1, max: 1, step: 0.01 },
    { path: ['material', 'tiling'], label: 'Tiling', type: 'vec2', step: 0.1 },
    { path: ['material', 'offset'], label: 'Offset', type: 'vec2', step: 0.01 },
    { path: ['material', 'wrap'], label: 'Wrap', type: 'enum', options: [{ value: 'repeat', label: 'Repeat' }, { value: 'clamp', label: 'Clamp' }, { value: 'mirror', label: 'Mirror' }] },
  ];

  /** Each primitive's rows, as `GEOMETRY_FIELDS` wrote them: label, minimum, maximum, step. */
  const PRIMITIVE_ROWS: Record<GeometryKind, [string, string, number, number | null, number][]> = {
    box: [
      ['width', 'Width', 0.01, null, 0.1],
      ['height', 'Height', 0.01, null, 0.1],
      ['depth', 'Depth', 0.01, null, 0.1],
      ['widthSegments', 'Segments X', 1, 256, 1],
      ['heightSegments', 'Segments Y', 1, 256, 1],
      ['depthSegments', 'Segments Z', 1, 256, 1],
    ],
    sphere: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['widthSegments', 'Segments U', 3, 128, 1],
      ['heightSegments', 'Segments V', 2, 64, 1],
    ],
    plane: [
      ['width', 'Width', 0.01, null, 0.5],
      ['height', 'Height', 0.01, null, 0.5],
      ['widthSegments', 'Segments X', 1, 512, 1],
      ['heightSegments', 'Segments Y', 1, 512, 1],
    ],
    capsule: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['height', 'Height', 0.01, null, 0.1],
    ],
    cylinder: [
      ['radiusTop', 'Radius top', 0, null, 0.1],
      ['radiusBottom', 'Radius bottom', 0, null, 0.1],
      ['height', 'Height', 0.01, null, 0.1],
    ],
    circle: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['segments', 'Segments', 3, 128, 1],
    ],
    ring: [
      ['innerRadius', 'Inner radius', 0, null, 0.05],
      ['outerRadius', 'Outer radius', 0.01, null, 0.05],
      ['thetaSegments', 'Segments', 3, 128, 1],
    ],
    torus: [
      ['radius', 'Radius', 0.01, null, 0.05],
      ['tube', 'Tube', 0.01, null, 0.02],
      ['radialSegments', 'Segments U', 3, 64, 1],
      ['tubularSegments', 'Segments V', 3, 256, 1],
    ],
    torusKnot: [
      ['radius', 'Radius', 0.01, null, 0.05],
      ['tube', 'Tube', 0.01, null, 0.02],
      ['p', 'Winding P', 1, 20, 1],
      ['q', 'Winding Q', 1, 20, 1],
      ['radialSegments', 'Segments U', 3, 64, 1],
      ['tubularSegments', 'Segments V', 3, 512, 1],
    ],
    tetrahedron: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['detail', 'Subdivisions', 0, 5, 1],
    ],
    octahedron: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['detail', 'Subdivisions', 0, 5, 1],
    ],
    dodecahedron: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['detail', 'Subdivisions', 0, 5, 1],
    ],
    icosahedron: [
      ['radius', 'Radius', 0.01, null, 0.1],
      ['detail', 'Subdivisions', 0, 5, 1],
    ],
  };

  it.each(Object.entries(PRIMITIVE_ROWS))('is, for a %s, what was written by hand, keyed by its primitive', (kind, primitive) => {
    const mesh = createMeshComponent(kindOf(kind));

    expect(rows(mesh)).toEqual([
      { path: ['castShadow'], label: 'Cast shadows' },
      { path: ['receiveShadow'], label: 'Receive shadows' },
      { kind: 'separator' },
      ...primitive.map(([key, label, min, max, step]) => ({
        path: ['geometry', key],
        label,
        type: 'number',
        min,
        ...(max === null ? {} : { max }),
        step,
      })),
      { kind: 'separator' },
      { params: { view: 'asset', assetKind: 'material', emptyLabel: 'Embedded' }, path: ['materialId'], label: 'Material' },
      { kind: 'action', title: 'Save as Asset…' },
      { kind: 'action', title: 'Make Unique' },
      ...MATERIAL_ROWS,
    ]);
    expect(paneEntriesFor(registries, services, mesh).key).toBe(`mesh:${kind}`);
  });

  const BOX = ['Cast shadows', 'Receive shadows', '—', 'Width', 'Height', 'Depth', 'Segments X', 'Segments Y', 'Segments Z', '—', 'Material'];
  const LOOK = ['Colour', 'Roughness', 'Metalness', 'Emissive', 'Emissive power', 'Opacity', 'Transparent', 'Wireframe', 'Side'];
  const UV = ['Tiling', 'Offset', 'Wrap'];

  it('shows a map\'s strength once the map is set, and Save or Make Unique by whether the material is shared', () => {
    const map = fixedId('asset', 'map');
    const box = createMeshComponent('box');
    const mapped = { ...box, material: { ...box.material, normalMapId: map, bumpMapId: map, aoMapId: map, displacementMapId: map } };
    const MAPS = ['Base colour map', 'Normal map', 'Bump map', 'Roughness map', 'Metalness map', 'Emissive map', 'Occlusion map', 'Alpha map', 'Displacement map'];

    expect(shown(box)).toEqual([...BOX, 'Save as Asset…', ...LOOK, ...MAPS, ...UV]);
    expect(shown({ ...box, materialId: map })).toEqual([...BOX, 'Make Unique', ...LOOK, ...MAPS, ...UV]);
    expect(shown(mapped)).toEqual([
      ...BOX,
      'Save as Asset…',
      ...LOOK,
      'Base colour map',
      'Normal map',
      'Normal strength',
      'Bump map',
      'Bump strength',
      'Roughness map',
      'Metalness map',
      'Emissive map',
      'Occlusion map',
      'Occlusion strength',
      'Alpha map',
      'Displacement map',
      'Displacement',
      'Displacement bias',
      ...UV,
    ]);
  });
});

function kindOf(kind: string): GeometryKind {
  const kinds: readonly GeometryKind[] = ['box', 'sphere', 'plane', 'capsule', 'cylinder', 'circle', 'ring', 'torus', 'torusKnot', 'tetrahedron', 'octahedron', 'dodecahedron', 'icosahedron'];
  return assertDefined(kinds.find((known) => known === kind), `the primitive ${kind}`);
}

describe('the model\'s pane', () => {
  const chair = (nodePath = ''): ComponentDoc => ({ ...modelType.create(), assetId: fixedId('asset', 'chair'), nodePath });

  it('is what was written by hand: no row for its file or its node, and Unpack after its material', () => {
    expect(rows(chair())).toEqual([
      { path: ['castShadow'], label: 'Cast shadows' },
      { path: ['receiveShadow'], label: 'Receive shadows' },
      { kind: 'separator' },
      { params: { view: 'asset', assetKind: 'material', emptyLabel: 'From file' }, path: ['materialId'], label: 'Material' },
      { kind: 'separator' },
      { kind: 'action', title: 'Unpack Model' },
    ]);
  });

  it('offers Unpack on the entity that draws the whole file alone', () => {
    expect(shown(chair())).toEqual(['Cast shadows', 'Receive shadows', '—', 'Material', '—', 'Unpack Model']);
    expect(shown(chair('0/1'))).toEqual(['Cast shadows', 'Receive shadows', '—', 'Material', '—']);
  });
});

function light(kind: LightKind, castShadow = false): LightComponent {
  return { ...createLight('point'), kind, castShadow };
}

/* What decides whether the Inspector builds a pane again or merely refreshes it. */
describe('the shape of a light’s pane', () => {
  it('gives every kind its own shape', () => {
    const kinds: readonly LightKind[] = [
      'ambient',
      'hemisphere',
      'directional',
      'point',
      'spot',
      'rectArea',
      'projector',
    ];
    const shapes = kinds.map((kind) => shape(light(kind)));
    expect(new Set(shapes).size).toBe(kinds.length);
  });

  it('changes shape when it starts casting a shadow', () => {
    // Six shadow rows appear with the tick. The hand-written signature had this
    // one right, and it is here because it is the thing most likely to be lost.
    expect(shape(light('directional', true))).not.toBe(shape(light('directional', false)));
  });

  it('hides the tick itself on a kind three has no shadow path for', () => {
    /*
     * `castShadow` is conditional on the kind, which is the thing the
     * hand-written signature could not know: it interpolated
     * `component.castShadow` whatever the light was. Asked of the schema, the
     * answer depends on the kind — and that is the whole difference between
     * restating a declaration and reading it.
     */
    const tick = paneEntriesFor(registries, services, light('rectArea')).entries.find(
      (entry) => 'path' in entry && entry.path[0] === 'castShadow',
    );
    expect(tick?.visibleWhen?.(light('rectArea'))).toBe(false);
    expect(tick?.visibleWhen?.(light('directional'))).toBe(true);
  });
});

describe('the shape of a model’s pane', () => {
  it('keeps its shape when a material is linked, which the switch did not', () => {
    /*
     * The one behaviour this commit changes, and it changes it for the better.
     *
     * The switch carried `model:${materialId ?? 'file'}`, borrowed from the mesh
     * arm where linking really does swap two buttons. A model has neither: its
     * material slot is unconditional and there is no "Save as Asset…" beside it,
     * because a model has no embedded `MaterialDef` to extract. So linking one
     * moved no row and still threw the pane away and rebuilt it. Now it
     * refreshes, which is what keeps focus and drag state.
     */
    const linked: ComponentDoc = { ...modelType.create(), materialId: fixedId('asset', 'mat-1') };
    expect(shape(linked)).toBe(shape(modelType.create()));
  });
});
