import { describe, expect, it } from 'vitest';
import {
  ASSET_META_VERSION,
  assertDefined,
  createAssetId,
  decodeAssetMeta,
  decodeAssetSettings,
  defineAssetKind,
  createMaterial,
  createMeshEntity,
  createPrefabDoc,
  modelFormat,
  modelKind,
  materialKind,
  physicsMaterialKind,
  prefabKind,
  textureKind,
  valueLibrary,
  type Decoded,
} from '../src/index';
import { createCoreRegistries } from '../src/registries';
import { builtInRegistries } from './registries';

/*
 * What an asset is, defined by its settings' schema and registered: each
 * kernel kind's defaults read back as themselves, and a sidecar is read
 * strictly — another envelope, another kind version, a field its kind refuses
 * are each named, never filled — while a kind no part registers is kept.
 */

const registries = builtInRegistries();

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

const sidecar = (settings: unknown, over: Record<string, unknown> = {}) => ({
  version: ASSET_META_VERSION,
  id: createAssetId(),
  kind: 'texture',
  kindVersion: 1,
  importedAt: 1,
  hash: 'h',
  settings,
  ...over,
});

describe('the kernel’s asset kinds', () => {
  it('decodes each kind’s own defaults as themselves', () => {
    for (const kind of registries.assetKinds.values()) {
      const settings = kind.create();
      expect(kind.decode(JSON.parse(JSON.stringify(settings)), [])).toEqual({ ok: true, value: settings });
      expect(settings.kind).toBe(kind.id);
    }
  });

  it('hands out a new object each time', () => {
    expect(textureKind.create()).not.toBe(textureKind.create());
    expect(modelKind.create().format).not.toBe(modelKind.create().format);
  });

  it('refuses a field missing, one extra, one of the wrong kind, and another kind’s settings, each at its path', () => {
    const { anisotropy: _anisotropy, ...without } = textureKind.create();
    expect(faults(textureKind.decode(without, ['settings']))).toEqual(['settings.anisotropy: is missing']);
    expect(faults(textureKind.decode({ ...textureKind.create(), sharpen: true }, ['settings']))).toEqual([
      'settings.sharpen: is no field this build reads',
    ]);
    expect(faults(textureKind.decode({ ...textureKind.create(), wrap: 'tile' }, ['settings']))).toEqual([
      'settings.wrap: expected one of "repeat", "clamp", "mirror", found "tile"',
    ]);
    expect(faults(textureKind.decode(modelKind.create(), ['settings']))).toEqual(['settings.kind: expected "texture", found "model"']);
  });

  it('reads a model’s format as a union under `format`', () => {
    const fbx = { ...modelKind.create(), format: modelFormat('fbx') };
    expect(modelKind.decode(fbx, [])).toEqual({ ok: true, value: fbx });
    expect(faults(modelKind.decode({ ...fbx, format: { kind: 'fbx', importCameras: true } }, []))).toEqual([
      'format.collisionMeshes: is missing',
      'format.importCameras: is no field this build reads',
    ]);
  });

  it('refuses a second kind under an id the registry holds, by name', () => {
    expect(() => registries.assetKinds.register(textureKind)).toThrow('The asset kind "texture" is already registered.');
  });

  it('has every kernel importer name a registered kind', () => {
    for (const importer of registries.importers.values()) expect(registries.assetKinds.get(importer.kind)).toBeDefined();
  });

  it('throws on a kind whose schema contradicts itself, when it is defined', () => {
    expect(() =>
      defineAssetKind({
        id: 'texture',
        version: 1,
        label: 'Broken',
        plural: 'Broken',
        settings: { size: { type: 'number', label: 'Size', default: 1, shownWhen: { field: 'none', equals: true } } },
      }),
    ).toThrow(/contradicts itself/);
  });
});

describe('an asset’s settings, by their registered kind', () => {
  it('decodes by the kind their `kind` names', () => {
    const settings = textureKind.create();
    expect(decodeAssetSettings(registries, settings)).toEqual({ ok: true, value: settings });
  });

  it('refuses a kind no part registers in one line', () => {
    expect(faults(decodeAssetSettings(registries, { kind: 'video' }, ['settings']))).toEqual([
      'settings.kind: expected a registered asset kind, found "video"',
    ]);
  });
});

describe('a sidecar', () => {
  it('reads one of this version, its kind at the version its settings were written by', () => {
    const value = sidecar(textureKind.create());
    expect(decodeAssetMeta(registries, value)).toEqual({ ok: true, value: { known: true, meta: value } });
  });

  it('refuses another envelope in one line, before anything else in it is read', () => {
    expect(faults(decodeAssetMeta(registries, sidecar({}, { version: 3 })))).toEqual([
      `version: written in format 3; this build reads format ${ASSET_META_VERSION} and does not convert it`,
    ]);
  });

  it('refuses another kind version, named', () => {
    expect(faults(decodeAssetMeta(registries, sidecar(textureKind.create(), { kindVersion: 2 })))).toEqual([
      'kindVersion: the "texture" kind written at version 2; this build reads version 1 and does not convert it',
    ]);
  });

  it('refuses settings of another kind than its own, and fills nothing', () => {
    expect(faults(decodeAssetMeta(registries, sidecar(modelKind.create())))).toEqual(['settings.kind: expected "texture", found "model"']);
    expect(faults(decodeAssetMeta(registries, sidecar({ kind: 'texture' })))).toContain('settings.colorSpace: is missing');
  });

  it('keeps one of a kind no part registers, unread', () => {
    const value = sidecar({ kind: 'probe.note', level: 3 }, { kind: 'probe.note' });
    const read = decodeAssetMeta(registries, value);
    expect(read).toEqual({ ok: true, value: { known: false, id: value.id, kind: 'probe.note' } });

    // The same sidecar in registries that know no kind at all.
    const bare = decodeAssetMeta(createCoreRegistries(), sidecar(textureKind.create()));
    expect(assertDefined(bare.ok ? bare.value : undefined, 'the read')).toMatchObject({ known: false, kind: 'texture' });
  });
});

/*
 * A library kind says how its documents are filed, once: the main, the window
 * and the build read and write them through it. Read strictly, as a scene is.
 */
describe('a library kind’s format', () => {
  const notes = valueLibrary({
    suffix: '.note.json',
    version: 2,
    values: { text: { type: 'string', label: 'Text', default: '' } },
  });

  it('writes stable bytes, which read back as the document', () => {
    const text = notes.write(registries, { text: 'hello' });
    expect(text).toBe(JSON.stringify({ material: { text: 'hello' }, version: 2 }, null, 2));
    expect(notes.read(registries, text, createAssetId())).toEqual({ ok: true, value: { text: 'hello' } });
  });

  it('refuses another version in one line, and a field missing or unknown at its path', () => {
    const id = createAssetId();
    expect(faults(notes.read(registries, JSON.stringify({ version: 1, material: { text: 'a' } }), id))).toEqual([
      'version: written in format 1; this build reads format 2 and does not convert it',
    ]);
    expect(faults(notes.read(registries, JSON.stringify({ version: 2, material: { size: 3 } }), id))).toEqual([
      'material.text: is missing',
      'material.size: is no field this build reads',
    ]);
    expect(faults(notes.read(registries, JSON.stringify({ version: 2 }), id))).toEqual(['material: is missing']);
    expect(faults(notes.read(registries, '{ not json', id))[0]).toContain('is not JSON');
  });

  it('is on the kernel’s three library kinds, a prefab read under the id it is given', () => {
    expect([materialKind, physicsMaterialKind, prefabKind].map((kind) => kind.library?.suffix)).toEqual([
      '.material.json',
      '.physics-material.json',
      '.prefab.json',
    ]);
    expect(materialKind.library?.values).toBeDefined();
    expect(prefabKind.library?.values).toBeUndefined();
    const material = assertDefined(materialKind.library, 'the material format');
    expect(material.read(registries, material.write(registries, createMaterial()), createAssetId())).toEqual({
      ok: true,
      value: createMaterial(),
    });
    const prefab = assertDefined(prefabKind.library, 'the prefab format');
    const crate = createMeshEntity('box');
    const id = createAssetId();
    const read = prefab.read(registries, prefab.write(registries, createPrefabDoc('Crate', [crate.entity], crate.entity.id)), id);
    expect(read.ok && read.value.id).toBe(id);
  });
});
