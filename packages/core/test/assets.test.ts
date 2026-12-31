import { describe, expect, it } from 'vitest';
import { assetKindForFile, defaultSettings } from '../src/assets/import';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

describe('assetKindForFile', () => {
  it('classifies by extension', () => {
    expect(assetKindForFile(registries, 'brick.PNG')).toBe('texture');
    expect(assetKindForFile(registries, 'sky.hdr')).toBe('texture');
  });

  it('ignores sidecars and unknown types', () => {
    // Sidecars are metadata about assets, never assets themselves; treating one
    // as an asset would give it its own sidecar, recursively.
    expect(assetKindForFile(registries, 'brick.png.meta.json')).toBeUndefined();
    expect(assetKindForFile(registries, 'notes.txt')).toBeUndefined();
    expect(assetKindForFile(registries, 'README')).toBeUndefined();
  });
});

describe('defaultSettings', () => {
  it('assumes an imported texture is a base-colour map', () => {
    // Normal, roughness and metalness maps must be retagged to linear by hand;
    // guessing from the file name would be wrong more often than not.
    expect(defaultSettings(registries, 'texture')).toMatchObject({ colorSpace: 'srgb' });
  });
});
