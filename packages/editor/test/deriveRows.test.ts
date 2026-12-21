import { modelFormat, modelKind, textureKind } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { deriveRows } from '../src/inspector/derivePane';
import { isSeparator } from '../src/inspector/fields';

/*
 * An asset kind's settings shown as a component's fields are: the rows the
 * import dialog binds come from the kind's schema, so the dialog has no list of
 * its own to keep in step with it.
 */

/** Each row as its path or `---` for a rule, and the paths shown for `value`. */
function layout(rows: ReturnType<typeof deriveRows>, value: object): { all: string[]; shown: string[] } {
  const all = rows.entries.map((row) => (isSeparator(row) ? '---' : row.path.join('.')));
  const shown = rows.entries.flatMap((row) => (isSeparator(row) || row.visibleWhen?.(value) === false ? [] : [row.path.join('.')]));
  return { all, shown };
}

describe('the rows of a kind’s settings', () => {
  it('gives a texture a row per field, anisotropy under mipmaps, and no row for the sniffed encoding', () => {
    const settings = textureKind.create();
    const rows = deriveRows(textureKind.settings, settings);
    expect(layout(rows, settings).all).toEqual(['colorSpace', 'wrap', 'flipY', 'maxSize', 'generateMipmaps', 'anisotropy']);
    expect(layout(rows, { ...settings, generateMipmaps: false }).shown).not.toContain('anisotropy');
    expect(rows.entries.find((row) => !isSeparator(row) && row.path[0] === 'maxSize')).toMatchObject({
      label: 'Max size',
      type: 'number',
      min: 64,
      max: 16384,
      step: 64,
    });
  });

  it("gives a model its trunk, then under a rule its format's own rows, with no selector", () => {
    const fbx = { ...modelKind.create(), format: modelFormat('fbx') };
    const rows = deriveRows(modelKind.settings, fbx);
    expect(layout(rows, fbx).all).toEqual([
      'scale',
      'upAxis',
      'importMaterials',
      'importAnimations',
      'generateColliders',
      'maxTextureSize',
      'compressGeometry',
      '---',
      'format.collisionMeshes',
    ]);

    const gltf = modelKind.create();
    const other = deriveRows(modelKind.settings, gltf);
    expect(other.key).not.toBe(rows.key);
    expect(layout(other, gltf).all.slice(-2)).toEqual(['format.importCameras', 'format.importLights']);
  });

  it('is the same list until the value holds another variant', () => {
    const settings = modelKind.create();
    expect(deriveRows(modelKind.settings, { ...settings, scale: 2 })).toBe(deriveRows(modelKind.settings, settings));
  });
});
