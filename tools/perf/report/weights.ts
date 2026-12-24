import { readFile, readdir } from 'node:fs/promises';
import { SourceMap } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { decodeSourceMap } from './allocations';

/*
 * What each feature weighs in what ships: the characters its sources wrote in
 * the bundles, as the bundles' own maps say. Nothing is built without it to be
 * compared with, which a feature of the kernel could not be.
 */

/**
 * A source's path from `repo`, and a package's from the `node_modules` that holds it: the other tree of an A/B links to
 * this one's, so that its packages are found outside it, where no feature would know them for its own.
 */
function pathFrom(repo: string, source: string): string {
  const path = relative(repo, source);
  const packages = path.indexOf('node_modules/');
  return packages === -1 ? path : path.slice(packages);
}

/** The characters each source wrote in a folder's scripts, by its path from `repo`: `''` for what none did. */
export async function weighScripts(repo: string, folder: string): Promise<Map<string, number>> {
  const weights = new Map<string, number>();
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.js')) continue;
    const text = await readFile(join(folder, file), 'utf8');
    const map = new SourceMap(decodeSourceMap(JSON.parse(await readFile(join(folder, `${file}.map`), 'utf8'))));
    const written = new Map<string, number>();
    for (const [line, content] of text.split('\n').entries()) {
      for (let column = 0; column < content.length; column += 1) {
        const entry = map.findEntry(line, column);
        const source = 'originalSource' in entry ? entry.originalSource : '';
        written.set(source, (written.get(source) ?? 0) + 1);
      }
    }
    for (const [source, length] of written) {
      const path = source === '' ? '' : pathFrom(repo, resolve(folder, source));
      weights.set(path, (weights.get(path) ?? 0) + length);
    }
  }
  return weights;
}

/** The kernel, which has what no feature owns. */
const KERNEL = 'base';

/** three itself: every feature draws with it, and none could leave with it. */
const THREE = 'node_modules/three/';

/** What each feature weighs of what was written: the sources it lists, or that a folder it lists holds. */
export function weightsOf(
  written: ReadonlyMap<string, number>,
  features: readonly { readonly id: string; readonly sources: readonly string[] }[],
): Map<string, number> {
  const weights = new Map(features.map(({ id }) => [id, 0]));
  for (const [path, length] of written) {
    const owner = features.find(({ sources }) => sources.some((source) => path === source || path.startsWith(`${source}/`)));
    if (owner === undefined && path.startsWith(THREE)) continue;
    const id = owner?.id ?? KERNEL;
    weights.set(id, (weights.get(id) ?? 0) + length);
  }
  return weights;
}
