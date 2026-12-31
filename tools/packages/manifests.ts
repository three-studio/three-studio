import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
// By its path and with its extension: Node runs these files as they are, to
// build the package this one would be imported from.
import { isRecord } from '../../packages/core/src/conform.ts';

/*
 * The packages, as their `package.json` say they are.
 *
 * Which there are is read from the disk; what each one is imported by, and which
 * it comes after, from its manifest. A build line per package said the same a
 * second time, in a script nobody read again: a module added to the repository
 * was built by nothing, and one that came to need another was built before it,
 * against what the last build had left.
 */

/** What a package takes from another, and who installs it: npm with it, or the app, which a peer asks for. */
export interface Need {
  readonly range: string;
  readonly kind: 'dependency' | 'peer' | 'optional peer';
}

/** What is read of a workspace's `package.json`. */
export interface Manifest {
  /** Its folder, from the repository's root: `packages/core`. */
  readonly folder: string;
  readonly name: string;
  readonly version: string;
  /** Whether npm may take it. */
  readonly published: boolean;
  /** What it may be imported by — `.`, `./core`, `./styles.css` —, the file each gives, and its declarations. */
  readonly exports: ReadonlyMap<string, { readonly file: string; readonly types: string | undefined }>;
  /** What it runs on, by name: its dependencies, then its peers. */
  readonly needs: ReadonlyMap<string, Need>;
  /** What it is built and tested with, by name. */
  readonly developsWith: ReadonlyMap<string, string>;
  /** Its own `build` script: what it ships and no entry of its says, as the command line's bundle and its player. */
  readonly build: string | undefined;
}

/** A `package.json`, decoded. What it gets wrong stops whoever reads it, by the file's path. */
export function manifestOf(folder: string, json: unknown): Manifest {
  const refused = (fault: string): Error => new Error(`${folder}/package.json: ${fault}`);
  if (!isRecord(json)) throw refused('is not an object');
  const { name, version, scripts } = json;
  if (typeof name !== 'string') throw refused('has no name');
  if (typeof version !== 'string') throw refused('has no version');

  const block = (key: string): (readonly [string, unknown])[] => (isRecord(json[key]) ? Object.entries(json[key]) : []);
  const ranges = (key: string): (readonly [string, string])[] =>
    block(key).flatMap(([other, range]) => (typeof range === 'string' ? [[other, range] as const] : []));
  const optional = new Set(block('peerDependenciesMeta').flatMap(([other, meta]) => (isRecord(meta) && meta['optional'] === true ? [other] : [])));
  const build = isRecord(scripts) ? scripts['build'] : undefined;
  return {
    folder,
    name,
    version,
    published: json['private'] !== true,
    exports: new Map(
      block('exports').map(([entry, target]) => {
        const { import: file, types } = isRecord(target) ? target : { import: target, types: undefined };
        if (typeof file !== 'string') throw refused(`exports ${entry} gives no file to import`);
        return [entry, { file, types: typeof types === 'string' ? types : undefined }];
      }),
    ),
    needs: new Map<string, Need>([
      ...ranges('dependencies').map(([other, range]) => [other, { range, kind: 'dependency' }] as const),
      ...ranges('peerDependencies').map(([other, range]) => [other, { range, kind: optional.has(other) ? 'optional peer' : 'peer' }] as const),
    ]),
    developsWith: new Map(ranges('devDependencies')),
    build: typeof build === 'string' ? build : undefined,
  };
}

/** Each after those it needs, and by name where that leaves a choice. */
export function inOrder<Package extends Pick<Manifest, 'name' | 'needs'>>(manifests: readonly Package[]): Package[] {
  const left = [...manifests].sort((a, b) => (a.name < b.name ? -1 : 1));
  const ordered: Package[] = [];
  while (left.length > 0) {
    const next = left.findIndex((manifest) => !left.some(({ name }) => manifest.needs.has(name)));
    if (next === -1) throw new Error(`${left.map(({ name }) => name).join(', ')} depend on each other`);
    ordered.push(...left.splice(next, 1));
  }
  return ordered;
}

/** The manifests in a folder of the repository's, one per folder in it that holds a `package.json`. */
export function manifestsIn(repo: string, folder: string): Manifest[] {
  return readdirSync(join(repo, folder))
    .map((name) => `${folder}/${name}`)
    .filter((workspace) => existsSync(join(repo, workspace, 'package.json')))
    .map((workspace) => manifestOf(workspace, JSON.parse(readFileSync(join(repo, workspace, 'package.json'), 'utf8'))));
}

/**
 * Every package, in the order they are built and published: the kernel's and
 * the modules, each after what it needs, then the command line, whose bundle
 * holds the sources of the others and waits for none of them.
 */
export function packagesInOrder(repo: string): Manifest[] {
  const libraries = [...manifestsIn(repo, 'packages'), ...manifestsIn(repo, 'modules')];
  return [...inOrder(libraries), ...manifestsIn(repo, 'apps').filter(({ published }) => published)];
}
