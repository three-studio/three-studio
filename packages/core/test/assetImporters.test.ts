import { describe, expect, it } from 'vitest';
import {
  assetDisplayName,
  assetKindForFile,
  assetKindInfo,
  defaultSettings,
  importerForFile,
  importPreviewUrl,
  parseImportPreviewUrl,
} from '../src/assets/import';
import { GltfImporter } from '../src/assets/import/importers/GltfImporter';
import { assertDefined } from '../src/assert';
import { fixedId } from '../src/ids';
import type { StagedFile } from '../src/assets/import';
import { activateCore } from '../src/activate';
import { createCoreRegistries } from '../src/registries';
import * as samples from '../../../test/samples/core';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
/** The directory and extensions of one kind, which every built-in kind has. */
const kindInfo = (kind: Parameters<typeof defaultSettings>[1]) =>
  assertDefined(assetKindInfo(registries).get(kind), `the ${kind} kind`);

describe('the importer registry', () => {
  it('picks an importer by the extension, however it is written', () => {
    expect(importerForFile(registries, 'brick.PNG')?.id).toBe('texture');
  });

  it('resolves the extensions that overlap by order rather than by luck', () => {
    // `.prefab.json`, `.material.json` and a bare `.json` are all `.json`.
    // Registration order is the whole answer.
    expect(assetKindForFile(registries, 'Rock.prefab.json')).toBe('prefab');
    expect(assetKindForFile(registries, 'Stone.material.json')).toBe('material');
    expect(assetKindForFile(registries, 'Holo.material.ts')).toBe('material');
  });

  it('takes a module’s kind by the suffix it says, and every other .json is still a material', () => {
    const own = builtInRegistries();
    samples.activate(own);
    expect(assetKindForFile(own, 'Slow.tuning.json')).toBe('sample.tuning');
    expect(assetKindForFile(own, 'Stone.material.json')).toBe('material');
    expect(assetKindForFile(own, 'legacy.json')).toBe('material');

    expect(assetDisplayName(own, 'Slow.tuning.json')).toBe('Slow');
    expect(assetKindInfo(own).get('sample.tuning')?.directory).toBe('tunings');
    expect(defaultSettings(own, 'sample.tuning')).toEqual({ kind: 'sample.tuning' });
  });

  it('takes nothing it has no importer for, sidecars included', () => {
    expect(assetKindForFile(registries, 'tree.glb.meta.json')).toBeUndefined();
    expect(assetKindForFile(registries, 'notes.txt')).toBeUndefined();
    expect(assetKindForFile(registries, 'README')).toBeUndefined();
  });

  it('derives the kind table from the importers themselves', () => {
    // Claimed only as `.prefab.json`, but a file dialog still needs `json`.
    expect(kindInfo('prefab').extensions).toContain('json');
  });

  it('lists the kinds in the order their first importer is registered', () => {
    expect([...assetKindInfo(registries).keys()]).toEqual([
      'prefab',
      'material',
      'model',
      'texture',
      'shader',
    ]);
  });

  /*
   * Nothing registers by being imported: a format is known to the registries a
   * root activated, and to no others — and those refuse a second importer under
   * an id they hold, keeping the first.
   */
  it('knows no format in registries nobody activated', () => {
    const empty = createCoreRegistries();
    expect(importerForFile(empty, 'tree.glb')).toBeUndefined();
    expect(assetKindInfo(empty).size).toBe(0);
    expect(() => defaultSettings(empty, 'model')).toThrow(/No importer registered/);
  });

  it('refuses a second importer under an id it holds, and keeps the first', () => {
    const own = createCoreRegistries();
    activateCore(own);
    const first = importerForFile(own, 'tree.glb');

    expect(() => own.importers.register(new GltfImporter())).toThrow('The importer "model.gltf" is already registered.');
    expect(importerForFile(own, 'tree.glb')).toBe(first);
  });

  it('strips a whole compound extension from a display name', () => {
    expect(assetDisplayName(registries, 'Stone.material.json')).toBe('Stone');
    expect(assetDisplayName(registries, 'Rock.prefab.json')).toBe('Rock');
    expect(assetDisplayName(registries, 'tree.glb')).toBe('tree');
    expect(assetDisplayName(registries, 'README')).toBe('README');
  });
});

describe('per-format defaults', () => {
  it('lets the kind win over what the name suggests', () => {
    expect(defaultSettings(registries, 'texture', 'weird.fbx')).toMatchObject({ kind: 'texture' });
  });

  it('reads what a texture name can say about how it stores light', () => {
    expect(defaultSettings(registries, 'texture', 'sky.hdr')).toMatchObject({ encoding: 'hdr' });
    expect(defaultSettings(registries, 'texture', 'sky.exr')).toMatchObject({ encoding: 'hdr' });
    expect(defaultSettings(registries, 'texture', 'brick.png')).toMatchObject({ encoding: 'sdr' });
  });

  it('gives every registered importer defaults of the kind it claims', () => {
    for (const importer of registries.importers.values()) {
      expect(importer.defaultSettings(`x.${importer.extensions[0] ?? 'json'}`).kind).toBe(
        importer.kind,
      );
    }
  });
});

describe('the preview URL', () => {
  const staged = (id: string, fileName: string): StagedFile => ({
    id,
    fileName,
    sourcePath: `/tmp/${fileName}`,
    sizeBytes: 0,
    importerId: fixedId('importer', 'model.fbx'),
    kind: 'model',
    formatLabel: 'FBX',
    settings: null,
    conflict: null,
    companions: [],
  });

  it('survives the round trip with its ids intact, case and all', () => {
    // The ids were in the host once. A host is case-insensitive and every URL
    // parser lowercases it, so a session called `Xq4A` came back as `xq4a`,
    // matched nothing, and every preview 404'd with no clue why.
    const url = importPreviewUrl('Xq4AbC', staged('lbCzs9VIzNOv', 'SM_HP_Tree.FBX'));

    expect(parseImportPreviewUrl(url)).toEqual({
      sessionId: 'Xq4AbC',
      fileId: 'lbCzs9VIzNOv',
      relativePath: 'SM_HP_Tree.FBX',
    });
  });

  it('keeps the extension last, which is what picks the loader', () => {
    expect(importPreviewUrl('s', staged('f', 'tree.gltf')).endsWith('/tree.gltf')).toBe(true);
  });

  it('reads a companion resolved against the file, as three does', () => {
    // `extractUrlBase` on the model's URL plus `maps/bark.png` — nothing has to
    // arrange this, which is exactly why the name has to be the last segment.
    const base = importPreviewUrl('s', staged('f', 'tree.gltf')).replace(/[^/]+$/, '');
    expect(parseImportPreviewUrl(`${base}maps/bark%20a.png`)).toEqual({
      sessionId: 's',
      fileId: 'f',
      relativePath: 'maps/bark a.png',
    });
  });

  it('refuses anything that is not one of ours', () => {
    expect(parseImportPreviewUrl('studio-asset://project/assets/tree.fbx')).toBeNull();
    expect(parseImportPreviewUrl('studio-import://elsewhere/s/f/tree.fbx')).toBeNull();
    expect(parseImportPreviewUrl('studio-import://session/s/f')).toBeNull();
    expect(parseImportPreviewUrl('not a url')).toBeNull();
  });
});
