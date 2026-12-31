import { describe, expect, it } from 'vitest';
import { assertDefined } from '../src/assert';
import { BUILD_FORMAT_VERSION, decodeBuildManifest, type BuildManifest } from '../src/assets/buildManifest';
import { textureKind } from '../src/assets/kinds';
import { unwrap, type Decoded } from '../src/decoded';
import { fixedId } from '../src/ids';

/*
 * `build.json` crosses from the build to a browser, and the player used to
 * take it as it came, asserted: a folder half uploaded failed on whatever field
 * was read first. Its structure is decoded here, with no registries; what only
 * they can read — a setting, an asset's settings, a document — rides through as
 * the JSON it is.
 */

const main = { id: fixedId('scene', 'main'), name: 'Main', path: 'scenes/main.1a2b3c4d.json' };

const manifest = (): BuildManifest => ({
  formatVersion: BUILD_FORMAT_VERSION,
  title: 'Races',
  modules: ['trails', 'sparks'],
  settings: { 'rendering.exposure': 1.5, 'weather.wind': { speed: 3 } },
  scenes: [main],
  assets: { brick: 'assets/textures/brick.1a2b3c4d.png' },
  assetSettings: { brick: { ...textureKind.create() } },
  libraries: { 'sample.tuning': { slow: { version: 1, values: { gain: 0.5 } } }, 'probe.note': { n1: 'any JSON' } },
  bundles: { 'sample.program': 'programs.1a2b3c4d.json' },
});

/** As the player has it: written, fetched, parsed. */
const read = (value: unknown): Decoded<BuildManifest> => decodeBuildManifest(JSON.parse(JSON.stringify(value)));

const faults = (value: unknown): string[] => {
  const decoded = read(value);
  return decoded.ok ? [] : decoded.diagnostics.map(({ code, message, path }) => `${code} ${path.join('.')}: ${message}`);
};

describe('build.json', () => {
  it('is read back as it was written, what only the registries can read passed on as JSON', () => {
    expect(unwrap(read(manifest()), 'build.json')).toEqual(manifest());
  });

  it('names no module where it runs on every one the player has, as a launch does', () => {
    expect(unwrap(read({ ...manifest(), modules: null }), 'build.json').modules).toBeNull();
    expect(faults({ ...manifest(), modules: 'sparks' })).toEqual([expect.stringMatching(/^field\.invalid modules: expected /)]);
  });

  it('of another format is refused first and alone, saying what to do', () => {
    const older = { formatVersion: 7, title: 3, scripts: null };
    expect(faults(older)).toEqual([
      `format.version formatVersion: holds format 7 data beside a player that reads format ${BUILD_FORMAT_VERSION}: build the game again`,
    ]);
    expect(faults({ title: 'Races' })).toHaveLength(1);
    expect(faults({ title: 'Races' })[0]).toMatch(/^format\.version formatVersion: holds format undefined data/);
  });

  it('is refused where a field is missing, unknown, or of another kind', () => {
    const { title: _title, ...untitled } = manifest();
    expect(faults(untitled)).toEqual(['field.missing title: is missing']);
    expect(faults({ ...manifest(), scripts: null, textureEncodings: {} })).toEqual([
      'field.unexpected scripts: is no field this version reads',
      'field.unexpected textureEncodings: is no field this version reads',
    ]);
    expect(
      faults({
        ...manifest(),
        scenes: [main, { ...main, id: 3 }],
        assets: { brick: 7 },
        assetSettings: { brick: 'small' },
        libraries: { 'sample.tuning': [] },
        bundles: { 'sample.program': null },
      }),
    ).toEqual([
      expect.stringMatching(/^field\.invalid scenes\.1\.id: expected a scene id/),
      expect.stringMatching(/^field\.invalid assets\.brick: expected a string/),
      expect.stringMatching(/^field\.invalid assetSettings\.brick: expected an object of settings/),
      expect.stringMatching(/^field\.invalid libraries\.sample\.tuning: expected an object/),
      expect.stringMatching(/^field\.invalid bundles\.sample\.program: expected a string/),
    ]);
  });

  it('is refused whole when it is no object: a page a server answered in its place', () => {
    expect(faults('<!doctype html>')).toEqual(['field.invalid : expected an object, found "<!doctype html>"']);
    expect(assertDefined(faults([])[0], 'the refusal')).toContain('expected an object');
  });
});
