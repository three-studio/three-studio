import { describe, expect, it } from 'vitest';
import {
  assertDefined,
  cameraType,
  componentAssets,
  componentCandidates,
  componentEntities,
  createCamera,
  createEntity,
  createGeometry,
  createLight,
  createLightEntity,
  createMaterial,
  createMeshComponent,
  createModelEntity,
  createPrefabInstance,
  decodeScene,
  expandPrefabs,
  findComponent,
  brokenReferencesOf,
  fixedId,
  insertEntity,
  instancedId,
  lightType,
  modelType,
  materialKind,
  meshType,
  prefabInstanceType,
  renameEntityReferences,
  scriptType,
  serializeScene,
  waterType,
  type ComponentDoc,
  type ComponentType,
  type EntityId,
  type GeometryKind,
  type LightKind,
  type ScriptPropValue,
  type WaterSun,
  unwrap,
} from '../src/index';
import * as samples from '../../../test/samples/core';
import { prefabWith, sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The kernel's types described by their fields: each one's blank component,
 * decoder and references now come from its schema, and nothing about the data
 * moved but what the format meant to move. Each factory's values as they were
 * written out by hand before, so that a new component starts exactly where it
 * did. What a feature's types start as is its own tests' to hold.
 */

/** What every new camera held before its type was a schema, but its id. */
const CAMERA = { type: 'camera', projection: 'perspective', fov: 60, near: 0.1, far: 2000, frustumSize: 10, isMain: false } as const;

/** A light of each kind, as `createLight` made it: the kind decides its intensity and whether it casts. */
const LIGHTS: readonly [LightKind, number, boolean][] = [
  ['ambient', 0.4, false],
  ['hemisphere', 0.8, false],
  ['directional', 2, true],
  ['point', 12, true],
  ['spot', 20, true],
  ['rectArea', 40, false],
  ['projector', 20, true],
];

const SHADOW = { bias: 0, normalBias: 0, radius: 1, blurSamples: 8, near: 0.5, far: 500, orthoSize: 5, focus: 1 };

describe('a new component of a type described by its fields', () => {
  it('is a camera as its factory made it', () => {
    expect(cameraType.create()).toEqual({ id: expect.any(String), ...CAMERA });
  });

  it('is a camera of the projection asked for', () => {
    expect(createCamera('orthographic')).toEqual({ id: expect.any(String), ...CAMERA, projection: 'orthographic' });
  });

  it.each(LIGHTS)('is a %s light at its own intensity, casting where it can', (kind, intensity, castShadow) => {
    expect(createLight(kind)).toEqual({
      id: expect.any(String),
      type: 'light',
      kind,
      color: '#ffffff',
      intensity,
      groundColor: '#4a4436',
      distance: 0,
      decay: 2,
      angle: Math.PI / 6,
      penumbra: 0.2,
      width: 1,
      height: 1,
      mapId: null,
      aspect: 0,
      castShadow,
      shadow: SHADOW,
    });
  });

  it('is a point light when nothing says which kind', () => {
    expect(lightType.create()).toMatchObject({ kind: 'point', intensity: 12, castShadow: true });
  });

  it('is at version 1, each type', () => {
    expect([cameraType, lightType].map((type) => type.version)).toEqual([1, 1]);
  });

  it('is a fresh value each time: no two share an object', () => {
    expect(createLight('spot').shadow).not.toBe(createLight('spot').shadow);
  });
});

/** A scene holding a camera and a light, every field away from its default. */
function heldScene(): { json: string; held: ComponentDoc[]; entityId: EntityId } {
  const held: ComponentDoc[] = [
    { ...createCamera('orthographic'), fov: 45, frustumSize: 7, isMain: true },
    {
      ...createLight('projector'),
      mapId: fixedId('asset', 'cookie'),
      angle: 0.3,
      shadow: { ...SHADOW, bias: -0.0005, focus: 2 },
    },
  ];
  const template = createEntity('Rig', held);
  return { json: serializeScene(registries, sceneWith([template])), held, entityId: template.entity.id };
}

describe('a component of a type described by its fields, through a file', () => {
  it('comes back equal, each of the two', () => {
    const { json, held, entityId } = heldScene();
    const scene = unwrap(decodeScene(registries, json), 'Scene file');

    for (const component of held) {
      expect(findComponent(scene, entityId, component.type)).toEqual(component);
    }
    expect(serializeScene(registries, scene)).toBe(json);
  });

  it.each([
    ['camera', 'projection', 'fisheye', 'one of "perspective", "orthographic"'],
    ['light', 'mapId', '', 'an asset id or null'],
  ] satisfies [ComponentType, string, unknown, string][])(
    'refuses its scene when a %s\'s %s is malformed, naming where',
    (type, field, value, expected) => {
      const { json, entityId } = heldScene();
      const file = JSON.parse(json);
      const [componentId] = Object.keys(file.components[type][entityId]);
      file.components[type][entityId][componentId ?? ''][field] = value;

      expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(
        `components.${type}.${entityId}.${componentId}.${field}: expected ${expected}`,
      );
    },
  );

  it('refuses a nested field where it sits: a light\'s shadow', () => {
    const { json, entityId } = heldScene();
    const file = JSON.parse(json);
    const [lightId] = Object.keys(file.components.light[entityId]);
    file.components.light[entityId][lightId ?? ''].shadow.bias = 'sharp';

    const refusal = (): unknown => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    expect(refusal).toThrow(`components.light.${entityId}.${lightId}.shadow.bias: expected a finite number, found "sharp"`);
  });
});

describe('the assets a component of these types names', () => {
  it('is a light\'s cookie, and none for a camera', () => {
    const cookie = fixedId('asset', 'cookie');
    const { held } = heldScene();

    expect(held.map((component) => componentAssets(registries, component))).toEqual([[], [cookie]]);
    expect(componentAssets(registries, createLight('point'))).toEqual([null]);
  });

  it('is read from a scene too', () => {
    const scene = sceneWith([]);
    const lamp = createEntity('Lamp', [{ ...createLight('projector'), mapId: fixedId('asset', 'cookie') }]);
    insertEntity(scene, lamp);

    expect(componentAssets(registries, findComponent(scene, lamp.entity.id, 'light') ?? createLight('point'))).toEqual([
      fixedId('asset', 'cookie'),
    ]);
  });
});

// ------------------------------------------------------------- mesh and water

/** Each primitive as `createGeometry` made it, but its kind. */
const PRIMITIVES = {
  box: { width: 1, height: 1, depth: 1, widthSegments: 1, heightSegments: 1, depthSegments: 1 },
  sphere: { radius: 0.5, widthSegments: 32, heightSegments: 16 },
  plane: { width: 10, height: 10, widthSegments: 1, heightSegments: 1 },
  capsule: { radius: 0.5, height: 1, capSegments: 8, radialSegments: 16 },
  cylinder: { radiusTop: 0.5, radiusBottom: 0.5, height: 1, radialSegments: 24 },
  circle: { radius: 0.5, segments: 32 },
  ring: { innerRadius: 0.25, outerRadius: 0.5, thetaSegments: 32 },
  torus: { radius: 0.4, tube: 0.15, radialSegments: 16, tubularSegments: 48 },
  torusKnot: { radius: 0.4, tube: 0.12, tubularSegments: 96, radialSegments: 16, p: 2, q: 3 },
  tetrahedron: { radius: 0.5, detail: 0 },
  octahedron: { radius: 0.5, detail: 0 },
  dodecahedron: { radius: 0.5, detail: 0 },
  icosahedron: { radius: 0.5, detail: 0 },
} as const satisfies Record<GeometryKind, object>;

/** The material every new mesh draws with, as `createMaterial` made it. */
const MATERIAL = {
  color: '#b7b7b7',
  roughness: 0.75,
  metalness: 0,
  emissive: '#000000',
  emissiveIntensity: 1,
  opacity: 1,
  transparent: false,
  wireframe: false,
  side: 'front',
  colorMap: null,
  normalMap: null,
  normalScale: 1,
  bumpMap: null,
  bumpScale: 1,
  roughnessMap: null,
  metalnessMap: null,
  emissiveMap: null,
  aoMap: null,
  aoIntensity: 1,
  alphaMap: null,
  displacementMap: null,
  displacementScale: 0.1,
  displacementBias: 0,
  tiling: [1, 1],
  offset: [0, 0],
  wrap: 'repeat',
} as const;

describe('a mesh', () => {
  it('starts as a cube of the default material, casting and receiving shadows', () => {
    expect(meshType.create()).toEqual({
      id: expect.any(String),
      type: 'mesh',
      castShadow: true,
      receiveShadow: true,
      geometry: { kind: 'box', ...PRIMITIVES.box },
      materialId: null,
      material: MATERIAL,
    });
    expect(createMaterial()).toEqual(MATERIAL);
    expect(createMaterial('#ff0000')).toEqual({ ...MATERIAL, color: '#ff0000' });
  });

  it.each(Object.entries(PRIMITIVES))('is a %s at the measures it had', (kind, measures) => {
    const geometry: unknown = { kind, ...measures };

    expect(createMeshComponent(isKind(kind)).geometry).toEqual(geometry);
    expect(createGeometry(isKind(kind))).toEqual(geometry);
  });

  it('names its material asset, then each map of its own material, in the order they were named', () => {
    const [shared, color, ao, height] = [
      fixedId('asset', 'shared'),
      fixedId('asset', 'color'),
      fixedId('asset', 'ao'),
      fixedId('asset', 'height'),
    ];
    const mesh = {
      ...meshType.create(),
      materialId: shared,
      material: { ...createMaterial(), colorMap: color, aoMap: ao, displacementMap: height },
    };

    expect(componentAssets(registries, mesh)).toEqual([shared, color, null, null, null, null, null, ao, null, height]);
    // And a material asset names the same, in the same order.
    expect(materialKind.library?.assets?.(mesh.material)).toEqual(componentAssets(registries, mesh).slice(1));
  });

  it('comes back from a file equal, its primitive and its material whole', () => {
    const mesh = { ...createMeshComponent('torusKnot'), materialId: fixedId('asset', 'shared'), castShadow: false };
    const template = createEntity('Knot', [mesh]);
    const json = serializeScene(registries, sceneWith([template]));

    expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), template.entity.id, 'mesh')).toEqual(mesh);
  });

  it('refuses a primitive this build does not know, and a malformed material, naming where', () => {
    const template = createEntity('Cube', [createMeshComponent('box')]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));
    const [id] = Object.keys(file.components.mesh[template.entity.id]);
    const stored = file.components.mesh[template.entity.id][id ?? ''];
    stored.geometry = { kind: 'teapot' };
    stored.material.side = 'inside';

    const refusal = (): unknown => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    expect(refusal).toThrow(`components.mesh.${template.entity.id}.${id}.geometry.kind: expected one of "box", "sphere"`);
    expect(refusal).toThrow(`components.mesh.${template.entity.id}.${id}.material.side: expected one of "front", "back", "double"`);
  });

  it('is at version 1', () => {
    expect([meshType.version, waterType.version]).toEqual([1, 1]);
  });
});

describe('a water surface', () => {
  it('starts as it did, lit by the sky', () => {
    expect(waterType.create()).toEqual({
      id: expect.any(String),
      type: 'water',
      geometry: { kind: 'plane', width: 50, height: 50, widthSegments: 1, heightSegments: 1 },
      normalMapId: null,
      waterColor: '#7f7f7f',
      alpha: 1,
      size: 1,
      speed: 1,
      direction: 0,
      choppiness: 1.5,
      distortionScale: 20,
      sun: { kind: 'sky' },
      resolutionScale: 0.5,
      side: 'front',
      fog: false,
    });
  });

  it('comes back from a file equal, whichever sun lights it', () => {
    const lamp = createLightEntity('directional');
    const suns: WaterSun[] = [
      { kind: 'sky' },
      { kind: 'light', entity: lamp.entity.id },
      { kind: 'custom', direction: [0, 1, 0], color: '#ffeedd' },
    ];
    for (const sun of suns) {
      const pond = createEntity('Pond', [{ ...waterType.create(), sun: structuredClone(sun) }]);
      const json = serializeScene(registries, sceneWith([lamp, pond]));

      expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), pond.entity.id, 'water')?.sun).toEqual(sun);
    }
  });

  it('names the light it is lit by, as a reference to an entity', () => {
    const lamp = createLightEntity('directional');
    const lit = { ...waterType.create(), sun: { kind: 'light', entity: lamp.entity.id } } as const;

    expect(componentEntities(registries, lit)).toEqual([lamp.entity.id]);
    expect(componentEntities(registries, waterType.create())).toEqual([]);
    expect(componentAssets(registries, { ...lit, normalMapId: fixedId('asset', 'ripples') })).toEqual([
      fixedId('asset', 'ripples'),
    ]);
  });

  it('is marked when the light it is lit by is gone', () => {
    const lamp = createLightEntity('directional');
    const pond = createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entity: lamp.entity.id } }]);

    const holds = () => true;
    expect(brokenReferencesOf(registries, sceneWith([lamp, pond]), pond.entity.id, holds).entitiesNamedBy).toEqual([]);
    expect(brokenReferencesOf(registries, sceneWith([pond]), pond.entity.id, holds).entitiesNamedBy).toEqual(['water']);
  });

  it('names, in a prefab\'s instance, the copy of the light it is lit by', () => {
    const lamp = createLightEntity('directional');
    const pond = createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entity: lamp.entity.id } }]);
    lamp.entity.children = [pond.entity.id];
    pond.entity.parent = lamp.entity.id;
    const prefab = prefabWith('Lit pond', [lamp, pond], lamp.entity.id);
    const PREFAB = fixedId('asset', 'lit-pond');
    const host = createEntity('Lit pond', [createPrefabInstance(PREFAB)]);

    const { scene } = expandPrefabs(registries, sceneWith([host]), { get: (id) => (id === PREFAB ? prefab : undefined) });

    expect(findComponent(scene, instancedId(host.entity.id, pond.entity.id), 'water')?.sun).toEqual({
      kind: 'light',
      entity: instancedId(host.entity.id, lamp.entity.id),
    });
  });

  it('refuses a sun of a kind this build does not know, and a light named by no id', () => {
    const pond = createEntity('Pond', [waterType.create()]);
    const file = JSON.parse(serializeScene(registries, sceneWith([pond])));
    const [id] = Object.keys(file.components.water[pond.entity.id]);
    const where = `components.water.${pond.entity.id}.${id}.sun`;

    file.components.water[pond.entity.id][id ?? ''].sun = { kind: 'moon' };
    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(`${where}.kind: expected one of "sky", "light", "custom"`);
    file.components.water[pond.entity.id][id ?? ''].sun = { kind: 'light', entity: '' };
    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(`${where}.entity: expected an entity id or null`);
  });
});

/** A primitive's kind, from a key of `PRIMITIVES`. */
function isKind(kind: string): GeometryKind {
  const known = Object.keys(PRIMITIVES).find((key): key is GeometryKind => key === kind);
  return assertDefined(known, `the primitive ${kind}`);
}

// --------------------------------------------------------- model, script, prefab

describe('a model', () => {
  it('starts drawing no file, the whole of it, with the file\'s own materials', () => {
    expect(modelType.create()).toEqual({
      id: expect.any(String),
      type: 'model',
      assetId: null,
      nodePath: '',
      nodeName: '',
      castShadow: true,
      receiveShadow: true,
      materialId: null,
    });
    const chair = fixedId('asset', 'chair');
    expect(createModelEntity(chair, 'Chair').components).toEqual([{ ...modelType.create(), id: expect.any(String), assetId: chair }]);
  });

  it('names its file and its material, and none where a slot is empty', () => {
    const chair = fixedId('asset', 'chair');
    const oak = fixedId('asset', 'oak');

    expect(componentAssets(registries, { ...modelType.create(), assetId: chair, materialId: oak })).toEqual([chair, oak]);
    expect(componentAssets(registries, modelType.create())).toEqual([null, null]);
  });
});

describe('a script', () => {
  it('starts with no script and no property set', () => {
    expect(scriptType.create()).toEqual({ id: expect.any(String), type: 'script', assetId: null, props: {} });
  });

  it('keeps each property a script declares, of any kind a property can hold, and refuses one that is none', () => {
    const props: Record<string, ScriptPropValue> = { speed: 3, name: 'door', open: true, size: [1, 2], aim: [0, 1, 0] };
    const template = createEntity('Door', [{ ...scriptType.create(), assetId: fixedId('asset', 'door-script'), props }]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));

    expect(findComponent(unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file'), template.entity.id, 'script')?.props).toEqual(props);

    const [id] = Object.keys(file.components.script[template.entity.id]);
    file.components.script[template.entity.id][id ?? ''].props.target = { id: 'x' };
    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(
      `components.script.${template.entity.id}.${id}.props.target: expected a number, a string, true or false, or two or three numbers`,
    );
  });

  it('counts each string property as a candidate, since only the script knows which name assets', () => {
    const script = { ...scriptType.create(), props: { speed: 3, texture: 'tex-wood', label: 'hello' } };

    expect(componentCandidates(registries, script)).toEqual(['tex-wood', 'hello']);
  });
});

describe('a prefab instance', () => {
  const LAMP = fixedId('asset', 'lamp');

  it('starts placing the prefab it is given, overriding nothing', () => {
    expect(createPrefabInstance(LAMP)).toEqual({ id: expect.any(String), type: 'prefabInstance', assetId: LAMP, overrides: {} });
    expect(prefabInstanceType.create()).toMatchObject({ assetId: null, overrides: {} });
  });

  it('keeps its overrides through a file, each part an override can hold', () => {
    const overrides = {
      bulb: { name: 'Bulb', visible: false, transform: { position: [0, 2, 0] }, components: { glow: { intensity: 4 } } },
      'inner/shade': { transform: { scale: [2, 2, 2], rotation: [0, 1, 0] } },
    };
    const template = createEntity('Lamp', [{ ...createPrefabInstance(LAMP), overrides }]);
    const json = serializeScene(registries, sceneWith([template]));

    expect(findComponent(unwrap(decodeScene(registries, json), 'Scene file'), template.entity.id, 'prefabInstance')?.overrides).toEqual(overrides);
  });

  it.each([
    ['an entity named by no id', { '': { name: 'Nobody' } }, ''],
    ['a name that is no text', { bulb: { name: 3 } }, 'bulb.name'],
    ['a visibility that is no flag', { bulb: { visible: 'no' } }, 'bulb.visible'],
    ['a position of two numbers', { bulb: { transform: { position: [0, 2] } } }, 'bulb.transform.position'],
    ['a part an override does not hold', { bulb: { colour: 'red' } }, 'bulb.colour'],
    ['a component named by no id', { bulb: { components: { '': { intensity: 4 } } } }, 'bulb.components.'],
  ])('refuses %s, naming where', (_what, overrides, where) => {
    const template = createEntity('Lamp', [createPrefabInstance(LAMP)]);
    const file = JSON.parse(serializeScene(registries, sceneWith([template])));
    const [id] = Object.keys(file.components.prefabInstance[template.entity.id]);
    file.components.prefabInstance[template.entity.id][id ?? ''].overrides = overrides;

    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(
      `components.prefabInstance.${template.entity.id}.${id}.overrides.${where}`,
    );
  });
});

describe('the references of every type', () => {
  it('read `null` as none in each of the three slots that held `\'\'`', () => {
    for (const component of [modelType.create(), scriptType.create(), prefabInstanceType.create()]) {
      expect(componentAssets(registries, component)[0]).toBeNull();
    }
  });

  it('are renamed in a copy: a relay\'s target, a script\'s entity property and a water\'s light', () => {
    const [frame, lamp, copyOfFrame, copyOfLamp] = [
      fixedId('entity', 'frame'),
      fixedId('entity', 'lamp'),
      fixedId('entity', 'frame-copy'),
      fixedId('entity', 'lamp-copy'),
    ];
    const rename = (id: EntityId): EntityId | undefined => (id === frame ? copyOfFrame : id === lamp ? copyOfLamp : undefined);
    const components: ComponentDoc[] = [
      { ...samples.relayType.create(), targetId: frame },
      { ...scriptType.create(), props: { target: lamp, label: 'hello', speed: 2 } },
      { ...waterType.create(), sun: { kind: 'light', entity: lamp } },
      { ...createLight('point') },
    ];

    const renamed = renameEntityReferences(registries, components, rename);

    expect(renamed[0]).toEqual({ ...components[0], targetId: copyOfFrame });
    expect(renamed[1]).toEqual({ ...components[1], props: { target: copyOfLamp, label: 'hello', speed: 2 } });
    expect(renamed[2]).toEqual({ ...components[2], sun: { kind: 'light', entity: copyOfLamp } });
    expect(renamed[3]).toBe(components[3]);
  });

  it('come, for every type of the kernel, from a schema at version 1', () => {
    for (const definition of registries.components.values()) {
      expect([definition.id, definition.version, typeof definition.decode]).toEqual([definition.id, 1, 'function']);
    }
  });
});
