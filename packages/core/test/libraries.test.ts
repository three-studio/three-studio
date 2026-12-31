import { describe, expect, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { prefabKind, textureKind } from '../src/assets/kinds';
import { decodeLibraries, documentsOf, encodeLibraries, readDocument, writeDocument, type Libraries } from '../src/assets/libraries';
import { valueLibrary } from '../src/assets/library';
import { unwrap, type Decoded } from '../src/decoded';
import { createAssetId, fixedId } from '../src/ids';
import { jsonOf, stableJson } from '../src/json';
import { createPrefabDoc, prefabJsonOf } from '../src/scene/prefab';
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
const FAST = fixedId('asset', 'fast');
const SLOW = fixedId('asset', 'slow');
const CRATE = fixedId('asset', 'crate');

const box = samples.boxEntity();
const crate = { ...createPrefabDoc('Crate', [box.entity], box.entity.id), id: CRATE };

const slow = { ...samples.tuningOf(null), gain: 0.02 };

const faults = (decoded: Decoded<unknown>): string[] =>
  decoded.ok ? [] : decoded.diagnostics.map(({ message, path }) => `${path.join('.')}: ${message}`);

describe('a document’s file', () => {
  it('is its kind’s version and its values, sorted for a diff, and reads back as the document', () => {
    const text = writeDocument(registries, samples.tuningKind, slow);
    expect(text).toBe(stableJson({ version: 1, tuning: slow }));
    expect(readDocument(registries, samples.tuningKind, text, SLOW)).toEqual({ ok: true, value: slow });
  });

  it('is a prefab’s with no id of its own, read under the one it is given', () => {
    const text = writeDocument(registries, prefabKind, crate);
    expect(text).toBe(stableJson(prefabJsonOf(registries, crate)));
    expect(readDocument(registries, prefabKind, text, CRATE)).toEqual({ ok: true, value: crate });
    expect(unwrap(readDocument(registries, prefabKind, text, FAST), 'Prefab file').id).toBe(FAST);
  });

  it('is refused at another version in one line, and at the path of a field missing or unknown', () => {
    const read = (text: string) => faults(readDocument(registries, samples.tuningKind, text, createAssetId()));
    expect(read(JSON.stringify({ version: 7, tuning: { gain: 'none' } }))).toEqual([
      'version: written in format 7; this version reads format 1 and does not convert it',
    ]);
    expect(read(JSON.stringify({ version: 1, tuning: { ...slow, gain: undefined, size: 3 } }))).toEqual([
      'tuning.gain: is missing',
      'tuning.size: is no field this version reads',
    ]);
    expect(read(JSON.stringify({ version: 1 }))).toEqual(['tuning: is missing']);
    expect(read('{ not json')[0]).toContain('is not JSON');
  });
});

describe('documents held by kind', () => {
  /** What a manifest holds: the JSON of each document's file, by kind then by asset id. */
  const values = () => ({
    'sample.tuning': { [SLOW]: { version: 1, tuning: slow } },
    prefab: { [CRATE]: JSON.parse(jsonOf(prefabJsonOf(registries, crate))) },
  });

  it('are read each by its kind, and come back typed by it', () => {
    const libraries = unwrap(decodeLibraries(registries, values(), []), 'the libraries');

    expect(documentsOf(libraries, samples.tuningKind).get(SLOW)?.gain).toBe(0.02);
    expect(documentsOf(libraries, prefabKind)).toEqual(new Map([[CRATE, crate]]));
    expect(documentsOf(libraries, prefabKind).get(CRATE)?.entities).toBeInstanceOf(Map);
    // Written again, as a build is: the values that were read, and no kind that holds nothing.
    const empty: Libraries = new Map([['sample.tuning', { format: assertDefined(samples.tuningKind.library, 'its format'), documents: new Map() }]]);
    expect(documentsOf(empty, samples.tuningKind).size).toBe(0);
    expect(jsonOf(encodeLibraries(registries, empty))).toBe(jsonOf({}));
    expect(JSON.parse(jsonOf(encodeLibraries(registries, libraries)))).toEqual(values());
  });

  it('are none for a kind another format read: a library is its own handle’s alone', () => {
    const format = valueLibrary({ suffix: '.tuning.json', version: 1, key: 'tuning', values: {} });
    const foreign: Libraries = new Map([['sample.tuning', { format, documents: new Map([[SLOW, {}]]) }]]);
    expect(documentsOf(foreign, samples.tuningKind).size).toBe(0);
    expect(documentsOf(foreign, textureKind).size).toBe(0);
  });

  it('are refused where each fault sits, every one of them, and pass by a kind nothing registers', () => {
    const { 'sample.tuning': tunings, prefab } = values();
    const read = decodeLibraries(
      registries,
      {
        'sample.tuning': { ...tunings, [FAST]: { version: 1, tuning: { ...slow, gain: 'loud' } } },
        prefab: { [CRATE]: { ...prefab[CRATE], version: 1 } },
      },
      ['libraries'],
    );
    expect(faults(read)).toEqual([
      expect.stringMatching(/^libraries\.prefab\.crate\.version: written in format 1/),
      expect.stringMatching(/^libraries\.sample\.tuning\.fast\.tuning\.gain: expected a finite number, found "loud"$/),
    ]);

    const unknown = unwrap(decodeLibraries(registries, { 'probe.note': { n1: { version: 9 } } }, []), 'the libraries');
    expect(unknown.size).toBe(0);
  });
});
