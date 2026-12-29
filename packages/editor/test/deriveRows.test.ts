import { textureKind } from '@three-studio/core';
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

  it('is the same list whatever the values', () => {
    const settings = textureKind.create();
    expect(deriveRows(textureKind.settings, { ...settings, maxSize: 512 })).toBe(deriveRows(textureKind.settings, settings));
  });
});
