import {
  conform,
  conformAssetSettings,
  conformMaterial,
  createMaterial,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * What the renderer sends, before it reaches the disk.
 *
 * TypeScript is gone at run time, so an IPC handler declaring
 * `material: MaterialDef` promises nothing at all: whatever runs in
 * the renderer — a project's own script, an imported module, a mistake — can
 * send any object. What crosses the bridge is decoded by its channel now; what
 * is left here is read where no channel stands: a material a window saves from
 * its own copy, an asset's settings written under the kind its file has.
 *
 * Every payload below is written by hand and deliberately wrong, because that
 * is the only way to test a guard: a well-formed one proves nothing.
 */

describe('a material', () => {
  it('does not corrupt the file when a field has the wrong type', () => {
    const material = conformMaterial({ ...createMaterial(), roughness: 'shiny', wireframe: 'yes' });
    expect(material.roughness).toBe(createMaterial().roughness);
    expect(material.wireframe).toBe(createMaterial().wireframe);
  });

  it('keeps a texture slot, and its empty value', () => {
    // A slot is `string | null`, which is the one shape a model cannot state:
    // the factory has `null` there, so `null` and a string are both accepted.
    expect(conformMaterial({ ...createMaterial(), colorMap: 'asset-1' }).colorMap).toBe('asset-1');
    expect(conformMaterial({ ...createMaterial(), colorMap: null }).colorMap).toBeNull();
    expect(conformMaterial({ ...createMaterial(), colorMap: 7 }).colorMap).toBeNull();
  });

  it('refuses a union member that is not one', () => {
    // A string is a string to `typeof`; the label records are what tell
    // `'front'` from `'sideways'`.
    expect(conformMaterial({ ...createMaterial(), side: 'sideways' }).side).toBe('front');
    expect(conformMaterial({ ...createMaterial(), side: 'double' }).side).toBe('double');
    expect(conformMaterial({ ...createMaterial(), wrap: 'wobble' }).wrap).toBe('repeat');
  });

  it('reads a union member only as an own key of its labels', () => {
    // `in` walks the prototype, and every record has a `constructor`.
    expect(conformMaterial({ side: 'constructor' }).side).toBe('front');
  });

  it('rejects a tuple of the wrong length', () => {
    // `tiling` is a `Vec2`. A three-element array is a different type, not a
    // longer one, and three lands in a shader as a silent mistake.
    expect(conformMaterial({ ...createMaterial(), tiling: [1, 2, 3] }).tiling).toEqual([1, 1]);
    expect(conformMaterial({ ...createMaterial(), tiling: [2, 3] }).tiling).toEqual([2, 3]);
  });

  it('builds a whole material out of nothing', () => {
    expect(conformMaterial(null)).toEqual(createMaterial());
    expect(conformMaterial('not an object')).toEqual(createMaterial());
  });
});

describe("an asset's import settings", () => {
  it('is filled from the importer that claims the file', () => {
    const kept = conformAssetSettings(registries, { kind: 'texture', anisotropy: 'lots' }, 'texture', 'a.png');
    expect(kept.kind).toBe('texture');
    expect((kept as { anisotropy: number }).anisotropy).toBe(1);
  });

  it('cannot be made to look like another kind', () => {
    // The kind is the sidecar's, and the payload does not get a vote: a `.png`
    // whose settings said `model` would be built as a mesh on the next load.
    const kept = conformAssetSettings(registries, { kind: 'model', scale: 1000 }, 'texture', 'a.png');
    expect(kept.kind).toBe('texture');
  });
});

describe('conform, on its own', () => {
  it('recurses into a nested shape', () => {
    const model = { a: 1, deep: { b: 'x', c: true } };
    expect(conform({ a: 2, deep: { b: 9, c: false } }, model)).toEqual({
      a: 2,
      deep: { b: 'x', c: false },
    });
  });

  it('replaces a nested value that is not an object', () => {
    expect(conform({ deep: 'flat' }, { deep: { b: 'x' } })).toEqual({ deep: { b: 'x' } });
  });
});
