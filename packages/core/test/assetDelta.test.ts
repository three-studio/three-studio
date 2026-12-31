import { describe, expect, it } from 'vitest';
import { applyAssetDelta, decodeAssetDelta, decodeAssetSnapshot, type AssetDelta } from '../src/assets/delta';
import { textureKind } from '../src/assets/kinds';
import { emptyManifest, type AssetEntry, type AssetManifest } from '../src/assets/schema';
import type { Decoded } from '../src/decoded';
import { createAssetId } from '../src/ids';

/*
 * What a project says of its assets: a snapshot, then a delta at each change.
 * Applied here as the project applies it to its own manifest and a window to
 * its copy, and read as a window reads it.
 */

function entry(name: string, over: Partial<AssetEntry> = {}): AssetEntry {
  return {
    id: createAssetId(),
    name,
    kind: 'texture',
    path: `assets/textures/${name}.png`,
    folder: 'textures',
    sizeBytes: 1024,
    modifiedAt: 1,
    importedAt: 2,
    hash: 'abc',
    settings: textureKind.create(),
    importedPath: null,
    ...over,
  };
}

const nothing: AssetDelta = { number: 2, entries: [], removed: [], folders: null, refused: null, documents: {}, reloaded: [] };
const refusedFile = {
  path: 'assets/textures/old.png.meta.json',
  diagnostics: [{ code: 'format.version', message: 'written at version 1', path: ['version'] }],
} as const;

const crossed = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

describe('a delta applied to a manifest', () => {
  const [a, b, c] = [entry('a'), entry('b'), entry('c')];
  const manifest: AssetManifest = { ...emptyManifest(), assets: [a, b, c], folders: ['textures'], refused: [refusedFile] };

  it('puts a changed entry in its place and a new one last, and keeps the object of every other', () => {
    const moved = { ...b, path: 'assets/walls/b.png', folder: 'walls' };
    const added = entry('d');

    const { assets } = applyAssetDelta(manifest, { ...nothing, entries: [added, moved] });

    expect(assets).toEqual([a, moved, c, added]);
    expect(assets[0]).toBe(a);
    expect(assets[2]).toBe(c);
  });

  it('drops the ids it removes', () => {
    expect(applyAssetDelta(manifest, { ...nothing, removed: [a.id, c.id] }).assets).toEqual([b]);
  });

  it('replaces the folders and the refusals only when it holds them', () => {
    const still = applyAssetDelta(manifest, nothing);
    expect(still.folders).toBe(manifest.folders);
    expect(still.refused).toBe(manifest.refused);

    const { folders, refused } = applyAssetDelta(manifest, { ...nothing, folders: [], refused: [] });
    expect([folders, refused]).toEqual([[], []]);
  });

  it('leaves the manifest it is given as it was', () => {
    const before = structuredClone(manifest);
    applyAssetDelta(manifest, { ...nothing, entries: [{ ...a, hash: 'def' }], removed: [b.id], folders: ['walls'] });
    expect(manifest).toEqual(before);
  });
});

describe('what a window hears', () => {
  const id = createAssetId();
  const delta: AssetDelta = {
    number: 7,
    entries: [entry('a')],
    removed: [createAssetId()],
    folders: ['textures'],
    refused: [refusedFile],
    documents: { 'sample.tuning': { [id]: '{}' } },
    reloaded: [id],
  };

  it('is read back as itself, folders and refusals that did not move included', () => {
    expect(decodeAssetDelta(crossed(delta))).toEqual({ ok: true, value: delta });
    expect(decodeAssetDelta(crossed(nothing))).toEqual({ ok: true, value: nothing });

    const snapshot = { number: 1, manifest: { ...emptyManifest(), assets: [entry('a')] }, documents: delta.documents };
    expect(decodeAssetSnapshot(crossed(snapshot))).toEqual({ ok: true, value: snapshot });
  });

  it('is refused at each fault’s place', () => {
    const { reloaded: _reloaded, ...without } = delta;
    expect(
      faults(
        decodeAssetDelta({ ...without, number: 'two', entries: [{ ...entry('a'), sizeBytes: 'big' }], removed: [''], documents: { 'sample.tuning': { [id]: 1 } } }),
      ).sort(),
    ).toEqual([
      `documents.sample.tuning.${id}: expected a string, found 1`,
      'entries.0.sizeBytes: expected a finite number, found "big"',
      'number: expected a finite number, found "two"',
      'reloaded: is missing',
      'removed: expected a list, each item an asset id, found [""]',
    ]);
    expect(faults(decodeAssetSnapshot({ number: 1, manifest: { ...emptyManifest(), folders: [3] }, documents: {} })).length).toBe(1);
    expect(faults(decodeAssetSnapshot(null)).length).toBe(1);
  });
});
