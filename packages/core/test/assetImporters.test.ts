import { describe, expect, it } from 'vitest';
import {
  AssetImporter,
  assetDisplayName,
  assetKindForFile,
  assetKindInfo,
  defaultSettings,
  importerForFile,
  importPreviewUrl,
  parseImportPreviewUrl,
} from '../src/assets/import';
import { TextureImporter } from '../src/assets/import/importers/TextureImporter';
import { assertDefined } from '../src/assert';
import { fixedId } from '../src/ids';
import type { StagedFile } from '../src/assets/import';
import { createCoreRegistries } from '../src/registries';
import * as samples from '../../../test/samples/core';
import { builtInRegistries } from './registries';

/** A second format of the signal's kind, silent as it starts, which takes any `.json` nobody claims by more of its name. */
class SignalLogImporter extends AssetImporter<ReturnType<typeof samples.signalKind.create>> {
  readonly id = fixedId('importer', 'test.signal-log');
  protected readonly definition = samples.signalKind;
  readonly directory = 'signals';
  readonly extensions = ['siglog', 'json'];
  override readonly suffixes = ['.signal.ts'];

  override get label(): string {
    return 'Signal log';
  }

  override defaultSettings(fileName: string) {
    return { ...super.defaultSettings(fileName), level: 0 };
  }
}

const registries = builtInRegistries();
samples.activate(registries);
registries.importers.register(new SignalLogImporter());

/** The directory and extensions of one kind, which every built-in kind has. */
const kindInfo = (kind: Parameters<typeof defaultSettings>[1]) =>
  assertDefined(assetKindInfo(registries).get(kind), `the ${kind} kind`);

describe('the importer registry', () => {
  it('picks an importer by the extension, however it is written', () => {
    expect(importerForFile(registries, 'brick.PNG')?.id).toBe('texture');
  });

  it('resolves the extensions that overlap by order rather than by luck', () => {
    // `.prefab.json`, `.tuning.json` and a bare `.json` are all `.json`: a
    // double extension wins, whoever registered first.
    const own = createCoreRegistries();
    own.importers.register(new SignalLogImporter());
    samples.activate(own);
    expect(assetKindForFile(own, 'Slow.tuning.json')).toBe('sample.tuning');
    expect(assetKindForFile(own, 'legacy.json')).toBe('sample.signal');

    expect(assetKindForFile(registries, 'Rock.prefab.json')).toBe('prefab');
    expect(assetKindForFile(registries, 'Slow.tuning.json')).toBe('sample.tuning');
    expect(assetKindForFile(registries, 'Horn.signal.ts')).toBe('sample.signal');
  });

  it('takes a module’s kind by the suffix it says', () => {
    expect(assetDisplayName(registries, 'Slow.tuning.json')).toBe('Slow');
    expect(assetKindInfo(registries).get('sample.tuning')?.directory).toBe('tunings');
    expect(defaultSettings(registries, 'sample.tuning')).toEqual({ kind: 'sample.tuning' });
  });

  it('is one per format, not one for the kind: each its label, its kind’s unless it says more', () => {
    expect(importerForFile(registries, 'horn.signal')?.id).toBe('sample.signal');
    expect(importerForFile(registries, 'horn.siglog')?.id).toBe('test.signal-log');
    expect(importerForFile(registries, 'horn.signal')?.label).toBe('Signal');
    expect(importerForFile(registries, 'horn.siglog')?.label).toBe('Signal log');
    expect(kindInfo('sample.signal')).toMatchObject({ directory: 'signals', extensions: expect.arrayContaining(['signal', 'siglog']) });
  });

  it('takes nothing it has no importer for, sidecars included', () => {
    expect(assetKindForFile(registries, 'horn.signal.meta.json')).toBeUndefined();
    expect(assetKindForFile(registries, 'notes.txt')).toBeUndefined();
    expect(assetKindForFile(registries, 'README')).toBeUndefined();
  });

  it('derives the kind table from the importers themselves', () => {
    // Claimed only as `.prefab.json`, but a file dialog still needs `json`.
    expect(kindInfo('prefab').extensions).toContain('json');
  });

  it('lists the kinds in the order their first importer is registered', () => {
    const own = createCoreRegistries();
    samples.activate(own);
    own.importers.register(new SignalLogImporter());
    own.importers.register(new TextureImporter());
    expect([...assetKindInfo(own).keys()]).toEqual(['sample.signal', 'sample.tuning', 'sample.program', 'texture']);
  });

  /*
   * Nothing registers by being imported: a format is known to the registries a
   * root activated, and to no others — and those refuse a second importer under
   * an id they hold, keeping the first.
   */
  it('knows no format in registries nobody activated', () => {
    const empty = createCoreRegistries();
    expect(importerForFile(empty, 'brick.png')).toBeUndefined();
    expect(assetKindInfo(empty).size).toBe(0);
    expect(() => defaultSettings(empty, 'texture')).toThrow(/No importer registered/);
  });

  it('refuses a second importer under an id it holds, and keeps the first', () => {
    const first = importerForFile(registries, 'brick.png');

    expect(() => registries.importers.register(new TextureImporter())).toThrow('The importer "texture" is already registered.');
    expect(importerForFile(registries, 'brick.png')).toBe(first);
  });

  it('strips a whole compound extension from a display name', () => {
    expect(assetDisplayName(registries, 'Horn.signal.ts')).toBe('Horn');
    expect(assetDisplayName(registries, 'Rock.prefab.json')).toBe('Rock');
    expect(assetDisplayName(registries, 'brick.png')).toBe('brick');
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

  it('falls back to the first importer of the kind when there is no file name', () => {
    expect(defaultSettings(registries, 'sample.signal', 'horn.siglog')).toMatchObject({ level: 0 });
    expect(defaultSettings(registries, 'sample.signal')).toEqual(samples.signalKind.create());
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
    importerId: fixedId('importer', 'sample.signal'),
    kind: 'sample.signal',
    formatLabel: 'Signal',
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
