import {
  assetKindForFile,
  componentCandidates,
  componentsOf,
  createEntity,
  createMeshEntity,
  decodeScene,
  findComponent,
  fixedId,
  serializeScene,
  unknownComponentTypes,
  unwrap,
} from '@three-studio/core';
import { scriptType, type ScriptPropValue } from '@three-studio/scripting/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries, kernelRegistries } from './registries';

const registries = gameRegistries();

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

describe('the file of a script', () => {
  it('is any TypeScript or JavaScript one, but a material written in TSL', () => {
    // A TSL material is a TypeScript module, so extension alone cannot tell it
    // apart from a behaviour script: the compound suffix is read first.
    expect(assetKindForFile(registries, 'Rotator.ts')).toBe('script');
    expect(assetKindForFile(registries, 'Rotator.js')).toBe('script');
    expect(assetKindForFile(registries, 'holo.material.ts')).toBe('material');
  });
});

/*
 * The module is a folder and a line in each root. Taking both away costs a
 * project nothing: its scenes open, their scripts are still in them, and the next
 * save writes them back, so that putting the module back finds what the author made.
 */
describe('a scene with scripts, in a build without the module', () => {
  const door = createEntity('Door', [
    { ...scriptType.create(), assetId: fixedId('asset', 'door-script'), props: { speed: 3, name: 'door', aim: [0, 1, 0] } },
    { ...scriptType.create(), assetId: fixedId('asset', 'creak-script') },
  ]);
  const text = serializeScene(registries, sceneWith([createMeshEntity('box'), door]));

  it('opens, each kept as a component of a type it does not define', () => {
    const kernel = kernelRegistries();
    const scene = unwrap(decodeScene(kernel, text), 'Scene file');

    expect(componentsOf(kernel, scene, door.entity.id)).toEqual([]);
    expect([...unknownComponentTypes(scene)]).toEqual(['script']);
  });

  it('is written back unchanged, and read again where the module is', () => {
    const kernel = kernelRegistries();
    const saved = serializeScene(kernel, unwrap(decodeScene(kernel, text), 'Scene file'));

    expect(JSON.parse(saved)).toEqual(JSON.parse(text));
    expect(serializeScene(registries, unwrap(decodeScene(registries, saved), 'Scene file'))).toBe(text);
  });
});
