import {
  assetKindForFile,
  componentCandidates,
  createEntity,
  decodeScene,
  findComponent,
  fixedId,
  serializeScene,
  unwrap,
} from '@three-studio/core';
import { scriptType, type ScriptPropValue } from '@three-studio/scripting/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';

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
