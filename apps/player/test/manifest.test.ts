import {
  BUILD_FORMAT_VERSION,
  activateCore,
  createCoreRegistries,
  createPrefabDoc,
  documentsOf,
  fixedId,
  jsonOf,
  prefabJsonOf,
  prefabKind,
  renderingExposure,
  textureKind,
  writeDocument,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { readBuild, readManifest } from '../src/manifest';

const registries = createCoreRegistries();
activateCore(registries);
samples.activate(registries);

/*
 * What the player says of a folder that is not what its exporter wrote — half
 * uploaded, of another version, edited by hand —: the game stops, and the page
 * shows these words. It used to take the file as it came, and to stop on
 * whichever field it read first.
 */

const horn = fixedId('asset', 'horn');
const crate = fixedId('asset', 'crate');
const slow = fixedId('asset', 'slow');
const box = samples.boxEntity();
const tuning = { ...samples.tuningOf(null), gain: 0.25 };
const prefab = { ...createPrefabDoc('Crate', [box.entity], box.entity.id), id: crate };

/** `build.json` as an export writes it, `changes` laid over it. */
const written = (changes: Readonly<Record<string, unknown>> = {}): string =>
  jsonOf({
    formatVersion: BUILD_FORMAT_VERSION,
    title: 'Races',
    modules: ['trails', 'sparks'],
    // One this build knows, and one whose module is not in it.
    settings: { 'rendering.exposure': 1.5, 'weather.wind': 3 },
    scenes: [{ id: 'main', name: 'Main', path: 'scenes/main.1a2b3c4d.json' }],
    assets: { horn: 'assets/horn.1a2b3c4d.signal' },
    assetSettings: { horn: { ...samples.signalKind.create(), level: 0.5 }, brick: textureKind.create() },
    libraries: {
      'sample.tuning': { slow: JSON.parse(writeDocument(registries, samples.tuningKind, tuning)) },
      prefab: { crate: prefabJsonOf(registries, prefab) },
    },
    bundles: { 'sample.program': 'programs.1a2b3c4d.json' },
    ...changes,
  });

/** What the page says of `text`; the empty string when it reads. */
function refusal(text: string): string {
  try {
    readBuild(registries, readManifest(text));
    return '';
  } catch (reason) {
    return reason instanceof Error ? reason.message : String(reason);
  }
}

describe('build.json, as its player reads it', () => {
  it('comes whole, its settings, asset settings and documents read by the registries', () => {
    const manifest = readManifest(written());
    const build = readBuild(registries, manifest);

    expect(manifest.scenes).toEqual([{ id: 'main', name: 'Main', path: 'scenes/main.1a2b3c4d.json' }]);
    expect(manifest.bundles['sample.program']).toBe('programs.1a2b3c4d.json');
    expect(build.settings.get(renderingExposure)).toBe(1.5);
    expect(build.assetSettings.get(horn)).toEqual({ ...samples.signalKind.create(), level: 0.5 });
    expect(documentsOf(build.libraries, samples.tuningKind).get(slow)).toEqual(tuning);
    expect(documentsOf(build.libraries, prefabKind).get(crate)).toEqual(prefab);

    const without = readBuild(registries, readManifest(written({ libraries: {} })));
    expect(documentsOf(without.libraries, samples.tuningKind).size).toBe(0);
  });

  it('passes by the documents of a kind this player does not hold: their module is not here to draw them', () => {
    expect(refusal(written({ libraries: { 'probe.note': { n1: { version: 9 } } } }))).toBe('');
  });

  it('names its modules before any of them is there to read the rest: nothing a registry decodes is read with them', () => {
    const broken = written({ libraries: { prefab: { crate: 'no prefab' } }, assetSettings: { brick: { kind: 'video' } } });

    expect(readManifest(broken).modules).toEqual(['trails', 'sparks']);
    expect(refusal(broken)).toMatch(/assetSettings\.brick\.kind/);
  });

  it('that is no JSON is refused by name: a page a server answered in its place', () => {
    expect(refusal('<!doctype html><title>Not found</title>')).toMatch(/^game\/build\.json[\s\S]*is not JSON/);
  });

  it('of another format is refused in one line that says what to do', () => {
    const older = refusal(written({ formatVersion: 7, scripts: null, prefabs: {} }));
    expect(older).toContain(
      `holds format 7 data beside a player that reads format ${BUILD_FORMAT_VERSION}: export the game again`,
    );
    expect(older).not.toContain('scripts');
  });

  it('is refused where a prefab, an asset’s settings or a setting is broken, each named', () => {
    expect(refusal(written({ libraries: { prefab: { crate: { ...prefabJsonOf(registries, prefab), entities: 3 } } } }))).toMatch(
      /^game\/build\.json[\s\S]*libraries\.prefab\.crate\.entities/,
    );
    expect(refusal(written({ assetSettings: { horn: { ...samples.signalKind.create(), level: 'loud' }, brick: { kind: 'video' } } }))).toMatch(
      /^game\/build\.json[\s\S]*assetSettings\.horn\.level[\s\S]*assetSettings\.brick\.kind/,
    );
    expect(refusal(written({ settings: { 'rendering.exposure': 'bright' } }))).toMatch(
      /^game\/build\.json[\s\S]*settings\.rendering\.exposure/,
    );
  });
});
