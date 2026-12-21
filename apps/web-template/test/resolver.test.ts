import { activateCore, createCoreRegistries, fixedId, modelKind, textureKind } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { buildResolver, readAssetSettings } from '../src/resolver';

const registries = createCoreRegistries();
activateCore(registries);

const tree = fixedId('asset', 'tree');
const brick = fixedId('asset', 'brick');

describe("the build's asset settings", () => {
  it('are read by their kind, and answered by the resolver', () => {
    const model = { ...modelKind.create(), scale: 0.01 };
    const settings = readAssetSettings(registries, JSON.parse(JSON.stringify({ tree: model, brick: textureKind.create() })));
    const resolver = buildResolver((path) => `https://game.test/${path}`, { tree: 'assets/tree.glb' }, {}, settings);

    expect(resolver.settings?.(tree)).toEqual(model);
    expect(resolver.settings?.(brick)).toEqual(textureKind.create());
    expect(resolver.settings?.(fixedId('asset', 'absent'))).toBeNull();
    expect(resolver.url(tree)).toBe('https://game.test/assets/tree.glb');
  });

  it('stop the game when one is refused, naming the manifest and the field', () => {
    expect(() => readAssetSettings(registries, { tree: { ...modelKind.create(), scale: 'big' }, brick: { kind: 'video' } })).toThrow(
      /game\/build\.json[\s\S]*assetSettings\.tree\.scale[\s\S]*assetSettings\.brick\.kind/,
    );
  });
});
