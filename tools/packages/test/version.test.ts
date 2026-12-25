import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { manifestOf, type Manifest } from '../manifests.ts';
import { atVersion, numberedFiles } from '../version.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const LOCK = 'package-lock.json';

describe("the repository's number, written anew", () => {
  // On a copy: every file that holds it, as it is and at another version.
  const before = new Map(numberedFiles(repo).map((path) => [path, readFileSync(join(repo, path), 'utf8')]));
  const after = new Map([...before].map(([path, text]) => [path, atVersion(text, '9.8.7')]));
  const read = (path: string): unknown => JSON.parse(after.get(path) ?? 'null');
  const manifests = [...after.keys()]
    .filter((path) => path.endsWith('/package.json'))
    .map((path) => manifestOf(path.replace('/package.json', ''), read(path)));

  /** The version of each of ours a workspace takes. */
  const taken = ({ needs, developsWith }: Manifest): string[] =>
    [...[...needs].map(([name, { range }]) => [name, range] as const), ...developsWith].flatMap(([name, range]) => (name.startsWith('@three-studio/') ? [range] : []));

  it("is every workspace's, and that of each of ours it takes; an app that takes whichever is here goes on doing so", () => {
    expect([...new Set(manifests.map(({ version }) => version))]).toEqual(['9.8.7']);
    expect(manifestOf('.', read('package.json')).version).toBe('9.8.7');
    expect([...new Set(manifests.filter(({ published }) => published).flatMap(taken))]).toEqual(['9.8.7']);
    expect(new Set(manifests.flatMap(taken))).toEqual(new Set(['9.8.7', '*']));
  });

  it("is the lock file's too, which says of each workspace what its manifest does", () => {
    const lock = read(LOCK);
    const locked = isRecord(lock) && isRecord(lock['packages']) ? lock['packages'] : {};
    expect(isRecord(lock) && lock['version']).toBe('9.8.7');
    for (const manifest of manifests) {
      const { version, needs, developsWith } = manifestOf(manifest.folder, locked[manifest.folder]);
      expect({ version, needs, developsWith }).toEqual({ version: manifest.version, needs: manifest.needs, developsWith: manifest.developsWith });
    }
  });

  it('is what the engine calls itself', () => {
    expect(after.get('packages/core/src/constants.ts')).toContain("ENGINE_VERSION = '9.8.7';");
  });

  it('leaves the rest as it was: put back, no file has moved', () => {
    const { version } = manifestOf('.', JSON.parse(before.get('package.json') ?? 'null'));
    for (const [path, text] of after) expect(atVersion(text, version) === before.get(path), path).toBe(true);
  });
});
