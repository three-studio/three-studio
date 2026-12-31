import { describe, expect, it } from 'vitest';
import { componentAssets } from '../src/components';
import { prefabInstanceType } from '../src/components/prefabInstance';
import { createPrefabInstance } from '../src/components/prefabInstance/defaults';
import { unwrap } from '../src/decoded';
import { fixedId, type EntityId } from '../src/ids';
import { findComponent, renameEntityReferences } from '../src/scene/components';
import { createEntity } from '../src/scene/entity';
import type { ComponentDoc } from '../src/scene/schema';
import { decodeScene, serializeScene } from '../src/scene/serialization';
import * as samples from '../../../test/samples/core';
import { sceneWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The kernel's own type described by its fields, and what every type's schema
 * gives: a blank component, a decoder, its references. What a feature's types
 * start as is its own tests' to hold.
 */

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
  it('read `null` as none in a slot nothing fills', () => {
    for (const component of [samples.beaconType.create(), samples.runnerType.create(), prefabInstanceType.create()]) {
      expect(componentAssets(registries, component)[0]).toBeNull();
    }
  });

  it('are renamed in a copy: a relay\'s target and a value a runner hands on', () => {
    const [frame, lamp, copyOfFrame, copyOfLamp] = [
      fixedId('entity', 'frame'),
      fixedId('entity', 'lamp'),
      fixedId('entity', 'frame-copy'),
      fixedId('entity', 'lamp-copy'),
    ];
    const rename = (id: EntityId): EntityId | undefined => (id === frame ? copyOfFrame : id === lamp ? copyOfLamp : undefined);
    const components: ComponentDoc[] = [
      { ...samples.relayType.create(), targetId: frame },
      { ...samples.runnerType.create(), values: { target: lamp, label: 'hello', speed: 2 } },
      samples.beaconType.create(),
    ];

    const renamed = renameEntityReferences(registries, components, rename);

    expect(renamed[0]).toEqual({ ...components[0], targetId: copyOfFrame });
    expect(renamed[1]).toEqual({ ...components[1], values: { target: copyOfLamp, label: 'hello', speed: 2 } });
    expect(renamed[2]).toBe(components[2]);
  });

  it('come, for every type of the kernel, from a schema at version 1', () => {
    for (const definition of registries.components.values()) {
      expect([definition.id, definition.version, typeof definition.decode]).toEqual([definition.id, 1, 'function']);
    }
  });
});
