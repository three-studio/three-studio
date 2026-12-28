import { fixedId, type AssetId, type AssetSettings } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { buildResolver } from '../src/resolver';

describe("the build's assets, for its cache", () => {
  it('are found by id, with what each was imported with, and an id the build does not list is no file', () => {
    const horn = fixedId('asset', 'horn');
    const absent = fixedId('asset', 'absent');
    const quiet: AssetSettings = { ...samples.signalKind.create(), level: 0.5 };
    const resolver = buildResolver(
      (path) => `https://game.test/${path}`,
      { horn: 'assets/horn.signal' },
      new Map<AssetId, AssetSettings>([[horn, quiet]]),
    );

    expect(resolver.url(horn)).toBe('https://game.test/assets/horn.signal');
    expect(resolver.settings?.(horn)).toEqual(quiet);
    expect(resolver.url(absent)).toBeNull();
    expect(resolver.settings?.(absent)).toBeNull();
  });
});
