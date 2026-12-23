import { describe, expect, it } from 'vitest';
import {
  MATERIAL_ASSET_VERSION,
  PHYSICS_MATERIAL_ASSET_VERSION,
  assertDefined,
  createAssetId,
  createMaterial,
  createMeshEntity,
  createPhysicsMaterial,
  createPrefabDoc,
  decodeLibraries,
  documentsOf,
  encodeLibraries,
  fixedId,
  jsonOf,
  materialKind,
  physicsMaterialKind,
  prefabJsonOf,
  prefabKind,
  readDocument,
  stableJson,
  textureKind,
  unwrap,
  valueLibrary,
  writeDocument,
  type Decoded,
  type Libraries,
} from '../src';
import { builtInRegistries } from './registries';

/*
 * A library kind says how its documents are filed, once, on the JSON of a file:
 * a file's text, a build's manifest and a device's launch are all read and
 * written through it, strictly, as a scene is. Held by kind, the documents come
 * back typed by the kind that is asked for them.
 */

const registries = builtInRegistries();
const STONE = fixedId('asset', 'stone');
const ICE = fixedId('asset', 'ice');
const CRATE = fixedId('asset', 'crate');

const box = createMeshEntity('box');
const crate = { ...createPrefabDoc('Crate', [box.entity], box.entity.id), id: CRATE };

const faults = (decoded: Decoded<unknown>): string[] =>
  decoded.ok ? [] : decoded.diagnostics.map(({ message, path }) => `${path.join('.')}: ${message}`);

describe('a document’s file', () => {
  it('is its kind’s version and its values, sorted for a diff, and reads back as the document', () => {
    const material = createMaterial('#c08040');
    const text = writeDocument(registries, materialKind, material);
    expect(text).toBe(stableJson({ version: MATERIAL_ASSET_VERSION, material }));
    expect(readDocument(registries, materialKind, text, STONE)).toEqual({ ok: true, value: material });

    const ice = { ...createPhysicsMaterial(), friction: 0.02 };
    const iceText = writeDocument(registries, physicsMaterialKind, ice);
    expect(iceText).toBe(stableJson({ version: PHYSICS_MATERIAL_ASSET_VERSION, material: ice }));
    expect(readDocument(registries, physicsMaterialKind, iceText, ICE)).toEqual({ ok: true, value: ice });
  });

  it('is a prefab’s with no id of its own, read under the one it is given', () => {
    const text = writeDocument(registries, prefabKind, crate);
    expect(text).toBe(stableJson(prefabJsonOf(registries, crate)));
    expect(readDocument(registries, prefabKind, text, CRATE)).toEqual({ ok: true, value: crate });
    expect(unwrap(readDocument(registries, prefabKind, text, STONE), 'Prefab file').id).toBe(STONE);
  });

  it('is refused at another version in one line, and at the path of a field missing or unknown', () => {
    const read = (text: string) => faults(readDocument(registries, physicsMaterialKind, text, createAssetId()));
    const ice = createPhysicsMaterial();
    expect(read(JSON.stringify({ version: 7, material: { friction: 'none' } }))).toEqual([
      'version: written in format 7; this build reads format 1 and does not convert it',
    ]);
    expect(read(JSON.stringify({ version: 1, material: { ...ice, friction: undefined, size: 3 } }))).toEqual([
      'material.friction: is missing',
      'material.size: is no field this build reads',
    ]);
    expect(read(JSON.stringify({ version: 1 }))).toEqual(['material: is missing']);
    expect(read('{ not json')[0]).toContain('is not JSON');
  });
});

describe('documents held by kind', () => {
  /** What a manifest holds: the JSON of each document's file, by kind then by asset id. */
  const values = () => ({
    material: { [STONE]: { version: MATERIAL_ASSET_VERSION, material: createMaterial('#c08040') } },
    prefab: { [CRATE]: JSON.parse(jsonOf(prefabJsonOf(registries, crate))) },
  });

  it('are read each by its kind, and come back typed by it', () => {
    const libraries = unwrap(decodeLibraries(registries, values(), []), 'the libraries');

    expect(documentsOf(libraries, materialKind).get(STONE)?.color).toBe('#c08040');
    expect(documentsOf(libraries, prefabKind)).toEqual(new Map([[CRATE, crate]]));
    expect(documentsOf(libraries, prefabKind).get(CRATE)?.entities).toBeInstanceOf(Map);
    expect(documentsOf(libraries, physicsMaterialKind).size).toBe(0);
    // Written again, as a build is: the values that were read, and no kind that holds nothing.
    const empty: Libraries = new Map([...libraries, ['physicsMaterial', { format: assertDefined(physicsMaterialKind.library, 'its format'), documents: new Map() }]]);
    expect(JSON.parse(jsonOf(encodeLibraries(registries, empty)))).toEqual(values());
  });

  it('are none for a kind another format read: a library is its own handle’s alone', () => {
    const format = valueLibrary({ suffix: '.material.json', version: 1, values: {} });
    const foreign: Libraries = new Map([['material', { format, documents: new Map([[STONE, {}]]) }]]);
    expect(documentsOf(foreign, materialKind).size).toBe(0);
    expect(documentsOf(foreign, textureKind).size).toBe(0);
  });

  it('are refused where each fault sits, every one of them, and pass by a kind nothing registers', () => {
    const { material, prefab } = values();
    const read = decodeLibraries(
      registries,
      {
        material: { ...material, [ICE]: { version: MATERIAL_ASSET_VERSION, material: { ...createMaterial(), roughness: 'rough' } } },
        prefab: { [CRATE]: { ...prefab[CRATE], version: 1 } },
      },
      ['libraries'],
    );
    expect(faults(read)).toEqual([
      expect.stringMatching(/^libraries\.material\.ice\.material\.roughness: expected a finite number, found "rough"$/),
      expect.stringMatching(/^libraries\.prefab\.crate\.version: written in format 1/),
    ]);

    const unknown = unwrap(decodeLibraries(registries, { 'probe.note': { n1: { version: 9 } } }, []), 'the libraries');
    expect(unknown.size).toBe(0);
  });
});
