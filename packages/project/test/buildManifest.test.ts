import {
  BUILD_FORMAT_VERSION,
  decodeBuildManifest,
  defaultSettings,
  fixedId,
  textureKind,
  unwrap,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetSettings,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { assembleManifest, type ManifestContents, type ShippedAsset } from '../src/build/manifest';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * The assembly is what an export and a device launch have in common: two
 * callers deciding what ships, one function deciding what `build.json` says
 * about it. Pinned here without a disk, since nothing it does needs one.
 */

function asset(
  id: AssetId,
  kind: AssetKind,
  path: string,
  settings: AssetSettings = defaultSettings(registries, kind, path),
): AssetEntry {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return {
    id,
    name: file.slice(0, file.lastIndexOf('.')),
    kind,
    path,
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings,
    importedPath: null,
  };
}

function contents(overrides: Partial<ManifestContents> = {}): ManifestContents {
  return {
    title: 'Game',
    modules: null,
    settings: {},
    scenes: [{ id: fixedId('scene', 'main'), name: 'Main', path: 'scenes/main.json' }],
    assets: [],
    libraries: {},
    bundles: new Map(),
    ...overrides,
  };
}

describe('assembling build.json', () => {
  it('writes the same bytes whatever order the project was read in', () => {
    // The tables used to follow the order the scan met the files in, which is
    // the order the volume lists a folder in: the same project exported on two
    // machines showed a diff in a build that had not changed.
    const a = { entry: asset(fixedId('asset', 'tex-a'), 'texture', 'assets/textures/a.png'), path: 'textures/a.1.png' };
    const b = { entry: asset(fixedId('asset', 'tex-b'), 'texture', 'assets/textures/b.png'), path: 'textures/b.2.png' };
    // What a document holds is passed on as it is: its kind alone reads it.
    const crate = { version: 1, name: 'Crate' };
    const slow = { version: 1, values: { gain: 0 } };

    // Each kind and each document in one order, and in the other: a record keeps the order it was filled in.
    const one = assembleManifest(
      contents({
        assets: [a, b],
        libraries: { prefab: { 'pr-a': crate, 'pr-b': crate }, 'sample.tuning': { 'tn-a': slow, 'tn-b': slow } },
        bundles: new Map([
          ['prefab', 'prefabs.1.bin'],
          ['sample.program', 'programs.2.json'],
        ]),
      }),
    );
    const other = assembleManifest(
      contents({
        assets: [b, a],
        libraries: { 'sample.tuning': { 'tn-b': slow, 'tn-a': slow }, prefab: { 'pr-b': crate, 'pr-a': crate } },
        bundles: new Map([
          ['sample.program', 'programs.2.json'],
          ['prefab', 'prefabs.1.bin'],
        ]),
      }),
    );
    expect(JSON.stringify(other)).toBe(JSON.stringify(one));
    expect(Object.keys(one.libraries)).toEqual(['prefab', 'sample.tuning']);
    expect(Object.keys(one.libraries['sample.tuning'] ?? {})).toEqual(['tn-a', 'tn-b']);
  });

  it('leaves out a kind with nothing to ship, and is read back whole by the player’s decoder', () => {
    const build = assembleManifest(contents({ modules: ['trails', 'sparks'], libraries: { 'sample.tuning': {}, prefab: { crate: { version: 3 } } } }));
    expect(build.libraries).toEqual({ prefab: { crate: { version: 3 } } });
    expect(build.bundles).toEqual({});
    expect(unwrap(decodeBuildManifest(JSON.parse(JSON.stringify(build))), 'build.json')).toEqual(build);
  });

  it('describes each shipped asset at the path it was given', () => {
    const texture = defaultSettings(registries, 'texture', 'brick.png');
    // An image whose file name does not say how it stores light: its settings do.
    const gain: AssetSettings = { ...textureKind.create(), encoding: 'ultrahdr' };
    const beep = asset(fixedId('asset', 'beep'), 'sample.signal', 'assets/signals/beep.signal');
    const shipped: ShippedAsset[] = [
      {
        entry: asset(fixedId('asset', 'brick'), 'texture', 'assets/textures/brick.png', texture),
        path: 'textures/brick.1.png',
      },
      {
        entry: asset(fixedId('asset', 'gain'), 'texture', 'assets/textures/gain.jpg', gain),
        path: 'textures/gain.2.jpg',
      },
      { entry: beep, path: 'signals/beep.3.signal' },
    ];

    const build = assembleManifest(contents({ assets: shipped }));

    expect(build.assets).toEqual({
      brick: 'textures/brick.1.png',
      gain: 'textures/gain.2.jpg',
      beep: 'signals/beep.3.signal',
    });
    expect(build.assetSettings).toEqual({ brick: texture, gain, beep: beep.settings });
  });

  it('carries the settings as overrides by id, as given, and nothing beside them', () => {
    // `forceWebGL` used to be repeated at the top for a player older than
    // `rendering`. This file only ever travels with its own player, so a field
    // kept for an older reader is a field nobody reads.
    const settings = { 'rendering.forceWebGL': true, 'scenes.loading': 'loading', 'weather.wind': 3 };
    const build = assembleManifest(contents({ settings }));
    expect(build.settings).toEqual(settings);
    expect(Object.keys(build)).not.toContain('forceWebGL');
    expect(Object.keys(build)).not.toContain('rendering');
  });

  it('lists the scenes in the order given, the entry first, each with its path', () => {
    // A name shared with another scene stays in the list: which one answers to
    // it is the player's to decide, and the entry comes first.
    const scenes = [
      { id: fixedId('scene', 'b'), name: 'Level', path: 'scenes/level.2.json' },
      { id: fixedId('scene', 'a'), name: 'Level', path: 'scenes/level.1.json' },
      { id: fixedId('scene', 'c'), name: '__proto__', path: 'scenes/proto.3.json' },
    ];
    const build = assembleManifest(contents({ scenes }));
    expect(build.scenes).toEqual(scenes);
    expect(Object.keys(build)).not.toContain('sceneNames');
  });

  it('passes the rest through, and says which format it is', () => {
    const build = assembleManifest(contents({ title: 'Mine', bundles: new Map([['sample.program', 'programs.1a2b3c4d.json']]) }));
    expect(build.title).toBe('Mine');
    expect(build.bundles).toEqual({ 'sample.program': 'programs.1a2b3c4d.json' });
    expect(build.formatVersion).toBe(BUILD_FORMAT_VERSION);
  });
});
