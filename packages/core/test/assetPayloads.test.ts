import { describe, expect, it } from 'vitest';
import {
  ASSET_MANIFEST_VERSION,
  createAssetId,
  createMaterial,
  createPhysicsMaterial,
  decodeAssetChange,
  decodeAssetEntry,
  decodeAssetImportResult,
  decodeAssetManifest,
  decodeKernelAssetSettings,
  decodeImportPlanItem,
  decodeImportSessionState,
  decodeMaterial,
  decodePhysicsMaterial,
  defaultSettings,
  fixedId,
  type AssetEntry,
  type AssetSettings,
  type Decoded,
  type ImportSessionState,
} from '../src/index';
import { builtInRegistries } from './registries';

/*
 * What the host hands a window about the project's assets, decoded where it
 * arrives: what the importers and factories make reads back as itself, and a
 * wrong value is refused at its path.
 */

const registries = builtInRegistries();

/** Every importer's settings for a file it claims: a sample of each kind, and of each model format. */
const samples: readonly AssetSettings[] = registries.importers
  .values()
  .map((importer) => defaultSettings(registries, importer.kind, `sample.${importer.suffixes[0] ?? importer.extensions[0] ?? ''}`));

const crossed = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

function entry(settings: AssetSettings): AssetEntry {
  return {
    id: createAssetId(),
    name: 'crate',
    kind: settings.kind,
    path: 'assets/models/crate.glb',
    folder: 'models',
    sizeBytes: 1024,
    modifiedAt: 1,
    importedAt: 2,
    hash: 'abc',
    settings,
    importedPath: null,
  };
}

describe('the asset settings', () => {
  it('covers every kind and every model format', () => {
    const formats = samples.flatMap((settings) => (settings.kind === 'model' ? [settings.format.kind] : []));
    expect(new Set(samples.map((settings) => settings.kind)).size).toBe(8);
    expect(new Set(formats)).toEqual(new Set(['fbx', 'gltf', 'obj']));
  });

  it('reads back each importer\'s, as itself', () => {
    for (const settings of samples) expect(decodeKernelAssetSettings(crossed(settings))).toEqual({ ok: true, value: settings });
  });

  it('reads an audio file\'s facts when it has them', () => {
    const audio = { kind: 'audio', loadMode: 'decode', gain: 1, forceMono: false, facts: { seconds: 2.5, channels: 2, sampleRate: 48_000 } };
    expect(decodeKernelAssetSettings(audio)).toEqual({ ok: true, value: audio });
  });

  it('refuses a kind or a format it does not know in one line, and a field of another variant', () => {
    expect(faults(decodeKernelAssetSettings({ kind: 'video' }, ['settings']))).toEqual([
      'settings.kind: expected one of "model", "texture", "material", "physicsMaterial", "prefab", "shader", "audio", "script", found "video"',
    ]);
    const model = samples.find((settings) => settings.kind === 'model');
    expect(faults(decodeKernelAssetSettings({ ...model, format: { kind: 'blend' } }))).toEqual([
      'format.kind: expected one of "gltf", "fbx", "obj", found "blend"',
    ]);
    const texture = samples.find((settings) => settings.kind === 'texture');
    expect(faults(decodeKernelAssetSettings({ ...texture, kind: 'shader', stage: 'render' }))).toContain(
      'colorSpace: is no field this build reads',
    );
  });
});

describe('the asset payloads', () => {
  it('reads back a manifest, a change and an import result, as themselves', () => {
    const assets = samples.map(entry);
    const manifest = { version: ASSET_MANIFEST_VERSION, assets, folders: ['models', 'models/props'] };
    expect(decodeAssetManifest(crossed(manifest))).toEqual({ ok: true, value: manifest });

    const change = { moved: [{ from: 'a', to: 'b' }], removed: ['c'], addedFolders: ['d'], removedFolders: [] };
    expect(decodeAssetChange(crossed(change))).toEqual({ ok: true, value: change });

    const result = { imported: assets.slice(0, 1), duplicates: [{ fileName: 'x.png', existingPath: 'assets/x.png' }], unsupported: ['y.zip'] };
    expect(decodeAssetImportResult(crossed(result))).toEqual({ ok: true, value: result });
  });

  it('refuses a wrong value at its path', () => {
    const asset = { ...entry(samples[0] ?? { kind: 'script' }), id: '', sizeBytes: 'big' };
    expect(faults(decodeAssetManifest({ version: 1, assets: [asset], folders: [3] }))).toEqual([
      'assets.0.id: expected an asset id, found ""',
      'assets.0.sizeBytes: expected a finite number, found "big"',
      'folders: expected a list, each item a string, found [3]',
    ]);
    expect(faults(decodeAssetEntry({ ...entry({ kind: 'script' }), kind: 'video' }))).toEqual([
      'kind: expected one of "model", "texture", "material", "physicsMaterial", "prefab", "shader", "audio", "script", found "video"',
    ]);
  });
});

describe('an import session', () => {
  const session: ImportSessionState = {
    sessionId: 's1',
    folder: 'models',
    files: [
      {
        id: 'f1',
        fileName: 'crate.fbx',
        sourcePath: '/in/crate.fbx',
        sizeBytes: 10,
        importerId: fixedId('importer', 'fbx'),
        kind: 'model',
        formatLabel: 'FBX',
        settings: defaultSettings(registries, 'model', 'crate.fbx'),
        conflict: { kind: 'duplicate', existingPath: 'assets/crate.fbx', existingId: 'a1' },
        companions: ['crate.png'],
      },
      {
        id: 'f2',
        fileName: 'notes.txt',
        sourcePath: '/in/notes.txt',
        sizeBytes: 1,
        importerId: null,
        kind: null,
        formatLabel: 'Unsupported',
        settings: null,
        conflict: { kind: 'name', existingPath: 'assets/notes.txt' },
        companions: [],
      },
    ],
  };

  it('reads back as itself, and a plan item too', () => {
    expect(decodeImportSessionState(crossed(session))).toEqual({ ok: true, value: session });
    const item = { fileId: 'f1', folder: 'models', fileName: 'crate.fbx', settings: defaultSettings(registries, 'model', 'crate.fbx') };
    expect(decodeImportPlanItem(crossed(item))).toEqual({ ok: true, value: item });
  });

  it('refuses a conflict of no known kind, and an importer that is no id', () => {
    const [first] = session.files;
    const file = { ...first, importerId: '', conflict: { kind: 'other' } };
    expect(faults(decodeImportSessionState({ ...session, files: [file] }))).toEqual([
      'files.0.importerId: expected an importer id or null, found ""',
      'files.0.conflict.kind: expected "duplicate" or "name", found "other"',
    ]);
  });
});

describe('the materials', () => {
  it('read back as themselves, and refuse a value out of their schema at its path', () => {
    expect(decodeMaterial(crossed(createMaterial('#ff0000')))).toEqual({ ok: true, value: createMaterial('#ff0000') });
    expect(decodePhysicsMaterial(crossed(createPhysicsMaterial()))).toEqual({ ok: true, value: createPhysicsMaterial() });
    expect(faults(decodePhysicsMaterial({ ...createPhysicsMaterial(), frictionCombine: 'sum' }, ['material']))).toEqual([
      'material.frictionCombine: expected one of "average", "min", "multiply", "max", found "sum"',
    ]);
  });
});
