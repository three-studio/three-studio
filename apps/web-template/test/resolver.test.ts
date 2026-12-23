import { fixedId, modelKind, type AssetId, type AssetSettings } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { buildResolver } from '../src/resolver';

describe("the build's assets, for its cache", () => {
  it('are found by id, with what each was imported with, and an id the build does not list is no file', () => {
    const tree = fixedId('asset', 'tree');
    const absent = fixedId('asset', 'absent');
    const model: AssetSettings = { ...modelKind.create(), scale: 0.01 };
    const resolver = buildResolver(
      (path) => `https://game.test/${path}`,
      { tree: 'assets/tree.glb' },
      new Map<AssetId, AssetSettings>([[tree, model]]),
    );

    expect(resolver.url(tree)).toBe('https://game.test/assets/tree.glb');
    expect(resolver.settings?.(tree)).toEqual(model);
    expect(resolver.url(absent)).toBeNull();
    expect(resolver.settings?.(absent)).toBeNull();
  });
});
