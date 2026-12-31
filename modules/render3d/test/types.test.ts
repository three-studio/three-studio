import {
  assertDefined,
  componentAssets,
  componentFits,
  createEntity,
  decodeScene,
  findComponent,
  fixedId,
  insertEntity,
  serializeScene,
  unwrap,
  type ComponentDoc,
  type ComponentType,
  type ComponentTypeId,
  type EntityId,
} from '@three-studio/core';
import {
  cameraType,
  createCamera,
  createGeometry,
  createLight,
  createMaterial,
  createMeshComponent,
  createModelEntity,
  lightType,
  materialKind,
  meshType,
  modelType,
  type GeometryKind,
  type LightKind,
} from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import * as samples from '../../../test/samples/core';
import { gameRegistries } from './registries';

const registries = gameRegistries();
samples.activate(registries);

/*
 * What draws a scene — meshes, models, lights and cameras — described by its
 * fields: each type's blank component, decoder and references come from its
 * schema. Each factory's values are written out here by hand, so that a new
 * component starts exactly where it did before.
 */

/** What every new camera held before its type was a schema, but its id. */
const CAMERA = { type: 'camera', projection: 'perspective', fov: 60, near: 0.1, far: 2000, frustumSize: 10, main: false } as const;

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
    { ...createCamera('orthographic'), fov: 45, frustumSize: 7, main: true },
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

  it('refuses its scene when a camera says main under the name it no longer has, naming both', () => {
    const { json, entityId } = heldScene();
    const file = JSON.parse(json);
    const [cameraId] = Object.keys(file.components.camera[entityId]);
    const { main, ...older } = file.components.camera[entityId][cameraId ?? ''];
    file.components.camera[entityId][cameraId ?? ''] = { ...older, isMain: main };

    const refusal = (): unknown => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file');
    expect(refusal).toThrow(`components.camera.${entityId}.${cameraId}.main: is missing`);
    expect(refusal).toThrow(`components.camera.${entityId}.${cameraId}.isMain: is no field this version reads`);
  });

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
  colorMapId: null,
  normalMapId: null,
  normalScale: 1,
  bumpMapId: null,
  bumpScale: 1,
  roughnessMapId: null,
  metalnessMapId: null,
  emissiveMapId: null,
  aoMapId: null,
  aoIntensity: 1,
  alphaMapId: null,
  displacementMapId: null,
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
      material: { ...createMaterial(), colorMapId: color, aoMapId: ao, displacementMapId: height },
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
    expect(meshType.version).toBe(1);
  });
});

/** A primitive's kind, from a key of `PRIMITIVES`. */
function isKind(kind: string): GeometryKind {
  const known = Object.keys(PRIMITIVES).find((key): key is GeometryKind => key === kind);
  return assertDefined(known, `the primitive ${kind}`);
}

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

describe('what these types say of each other on one entity', () => {
  const present = (...types: ComponentTypeId[]): ReadonlySet<ComponentTypeId> => new Set(types);

  it('refuses a mesh beside a model, and a model beside a mesh, though only the mesh says so', () => {
    expect(componentFits(registries, 'mesh', present('model'))).toBe(false);
    expect(componentFits(registries, 'model', present('mesh'))).toBe(false);
    expect(componentFits(registries, 'mesh', present('sample.relay', 'sample.runner'))).toBe(true);
  });

  it('refuses a second of a type that does not stack, a Camera', () => {
    expect(componentFits(registries, 'camera', present('camera'))).toBe(false);
    expect(componentFits(registries, 'camera', present('light'))).toBe(true);
  });
});
