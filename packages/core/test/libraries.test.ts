import { describe, expect, it } from 'vitest';
import {
  MATERIAL_ASSET_VERSION,
  assertDefined,
  createAssetId,
  createMaterial,
  createMeshEntity,
  createPrefabDoc,
  decodeLibraries,
  documentsOf,
  encodeLibraries,
  fixedId,
  jsonOf,
  materialKind,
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
import * as samples from '../../../test/samples/core';
import { builtInRegistries } from './registries';

/*
 * A library kind says how its documents are filed, once, on the JSON of a file:
 * a file's text, a build's manifest and a device's launch are all read and
 * written through it, strictly, as a scene is. Held by kind, the documents come
 * back typed by the kind that is asked for them.
 */

const registries = builtInRegistries();
samples.activate(registries);
const STONE = fixedId('asset', 'stone');
const SLOW = fixedId('asset', 'slow');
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

    const slow = { ...samples.tuningOf(null), gain: 0.02 };
    const slowText = writeDocument(registries, samples.tuningKind, slow);
    expect(slowText).toBe(stableJson({ version: 1, material: slow }));
    expect(readDocument(registries, samples.tuningKind, slowText, SLOW)).toEqual({ ok: true, value: slow });
  });

  it('is a prefab’s with no id of its own, read under the one it is given', () => {
    const text = writeDocument(registries, prefabKind, crate);
    expect(text).toBe(stableJson(prefabJsonOf(registries, crate)));
    expect(readDocument(registries, prefabKind, text, CRATE)).toEqual({ ok: true, value: crate });
    expect(unwrap(readDocument(registries, prefabKind, text, STONE), 'Prefab file').id).toBe(STONE);
  });

  it('is refused at another version in one line, and at the path of a field missing or unknown', () => {
    const read = (text: string) => faults(readDocument(registries, samples.tuningKind, text, createAssetId()));
    const slow = samples.tuningOf(null);
    expect(read(JSON.stringify({ version: 7, material: { gain: 'none' } }))).toEqual([
      'version: written in format 7; this build reads format 1 and does not convert it',
    ]);
    expect(read(JSON.stringify({ version: 1, material: { ...slow, gain: undefined, size: 3 } }))).toEqual([
      'material.gain: is missing',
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
    expect(documentsOf(libraries, samples.tuningKind).size).toBe(0);
    // Written again, as a build is: the values that were read, and no kind that holds nothing.
    const empty: Libraries = new Map([...libraries, ['sample.tuning', { format: assertDefined(samples.tuningKind.library, 'its format'), documents: new Map() }]]);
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
        material: { ...material, [SLOW]: { version: MATERIAL_ASSET_VERSION, material: { ...createMaterial(), roughness: 'rough' } } },
        prefab: { [CRATE]: { ...prefab[CRATE], version: 1 } },
      },
      ['libraries'],
    );
    expect(faults(read)).toEqual([
      expect.stringMatching(/^libraries\.material\.slow\.material\.roughness: expected a finite number, found "rough"$/),
      expect.stringMatching(/^libraries\.prefab\.crate\.version: written in format 1/),
    ]);

    const unknown = unwrap(decodeLibraries(registries, { 'probe.note': { n1: { version: 9 } } }, []), 'the libraries');
    expect(unknown.size).toBe(0);
  });
});
