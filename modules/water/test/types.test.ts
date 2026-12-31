import {
  brokenReferencesOf,
  componentAssets,
  componentEntities,
  createEntity,
  createPrefabInstance,
  decodeScene,
  expandPrefabs,
  findComponent,
  fixedId,
  instancedId,
  renameEntityReferences,
  serializeScene,
  unwrap,
  type ComponentDoc,
} from '@three-studio/core';
import { createLightEntity } from '@three-studio/render3d/core';
import { waterType, type WaterSun } from '@three-studio/water/core';
import { describe, expect, it } from 'vitest';
import { prefabWith, sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';

const registries = gameRegistries();

/* A water's fields, and the sun it is lit by: the sky's, a light's — an entity it names — or its own. */

describe('a water surface', () => {
  it('starts as it did, lit by the sky', () => {
    expect(waterType.create()).toEqual({
      id: expect.any(String),
      type: 'water',
      geometry: { kind: 'plane', width: 50, height: 50, widthSegments: 1, heightSegments: 1 },
      normalMapId: null,
      color: '#7f7f7f',
      opacity: 1,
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

  it('is at version 1', () => {
    expect(waterType.version).toBe(1);
  });

  it('comes back from a file equal, whichever sun lights it', () => {
    const lamp = createLightEntity('directional');
    const suns: WaterSun[] = [
      { kind: 'sky' },
      { kind: 'light', entityId: lamp.entity.id },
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
    const lit = { ...waterType.create(), sun: { kind: 'light', entityId: lamp.entity.id } } as const;

    expect(componentEntities(registries, lit)).toEqual([lamp.entity.id]);
    expect(componentEntities(registries, waterType.create())).toEqual([]);
    expect(componentAssets(registries, { ...lit, normalMapId: fixedId('asset', 'ripples') })).toEqual([
      fixedId('asset', 'ripples'),
    ]);
  });

  it('has that light renamed in a copy, and is left as it is where it names none', () => {
    const [lamp, copyOfLamp] = [fixedId('entity', 'lamp'), fixedId('entity', 'lamp-copy')];
    const components: ComponentDoc[] = [
      { ...waterType.create(), sun: { kind: 'light', entityId: lamp } },
      waterType.create(),
    ];

    const renamed = renameEntityReferences(registries, components, (id) => (id === lamp ? copyOfLamp : undefined));

    expect(renamed[0]).toEqual({ ...components[0], sun: { kind: 'light', entityId: copyOfLamp } });
    expect(renamed[1]).toBe(components[1]);
  });

  it('is marked when the light it is lit by is gone', () => {
    const lamp = createLightEntity('directional');
    const pond = createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entityId: lamp.entity.id } }]);

    const holds = () => true;
    expect(brokenReferencesOf(registries, sceneWith([lamp, pond]), pond.entity.id, holds).entitiesNamedBy).toEqual([]);
    expect(brokenReferencesOf(registries, sceneWith([pond]), pond.entity.id, holds).entitiesNamedBy).toEqual(['water']);
  });

  it('names, in a prefab\'s instance, the copy of the light it is lit by', () => {
    const lamp = createLightEntity('directional');
    const pond = createEntity('Pond', [{ ...waterType.create(), sun: { kind: 'light', entityId: lamp.entity.id } }]);
    lamp.entity.children = [pond.entity.id];
    pond.entity.parent = lamp.entity.id;
    const prefab = prefabWith('Lit pond', [lamp, pond], lamp.entity.id);
    const PREFAB = fixedId('asset', 'lit-pond');
    const host = createEntity('Lit pond', [createPrefabInstance(PREFAB)]);

    const { scene } = expandPrefabs(registries, sceneWith([host]), { get: (id) => (id === PREFAB ? prefab : undefined) });

    expect(findComponent(scene, instancedId(host.entity.id, pond.entity.id), 'water')?.sun).toEqual({
      kind: 'light',
      entityId: instancedId(host.entity.id, lamp.entity.id),
    });
  });

  it('refuses a sun of a kind this build does not know, and a light named by no id', () => {
    const pond = createEntity('Pond', [waterType.create()]);
    const file = JSON.parse(serializeScene(registries, sceneWith([pond])));
    const [id] = Object.keys(file.components.water[pond.entity.id]);
    const where = `components.water.${pond.entity.id}.${id}.sun`;

    file.components.water[pond.entity.id][id ?? ''].sun = { kind: 'moon' };
    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(`${where}.kind: expected one of "sky", "light", "custom"`);
    file.components.water[pond.entity.id][id ?? ''].sun = { kind: 'light', entityId: '' };
    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(`${where}.entityId: expected an entity id or null`);
  });
});

describe('a fresh water surface', () => {
  it('starts at three’s own behaviour, so nothing added before them moves', () => {
    const water = waterType.create();

    expect(water.speed).toBe(1);
    expect(water.direction).toBe(0);
    expect(water.choppiness).toBe(1.5);
  });

  it('refuses a surface saved before the three existed, naming each', () => {
    const { speed: _s, direction: _d, choppiness: _c, ...older } = waterType.create();
    const decoded = waterType.decode(older, []);

    expect(decoded.ok ? [] : decoded.diagnostics.map(({ code, path }) => `${code} ${path.join('.')}`)).toEqual([
      'field.missing speed',
      'field.missing direction',
      'field.missing choppiness',
    ]);
  });
});
