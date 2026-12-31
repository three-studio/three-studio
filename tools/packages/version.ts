import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestsIn } from './manifests.ts';

/*
 * `npm run version:packages 0.7.0`: the repository's one number, written
 * wherever it is held. Each package takes the others at this very number, so a
 * bump by hand goes through twenty files, and one it forgets has npm pair two
 * versions that were never tested together.
 */

/** The files that hold the number: every manifest, npm's lock, and what the engine calls itself. */
export function numberedFiles(repo: string): string[] {
  const workspaces = ['packages', 'modules', 'apps'].flatMap((folder) => manifestsIn(repo, folder));
  return ['package.json', ...workspaces.map(({ folder }) => `${folder}/package.json`), 'package-lock.json', 'packages/core/src/constants.ts'];
}

/**
 * One of those files with another number: a workspace's own version, which
 * follows its name, that of each of ours it takes, and the engine's. In the
 * text, since a manifest keeps the layout it was written with; whatever is not
 * ours keeps its version, and what takes ours at `*` its star.
 */
export function atVersion(text: string, version: string): string {
  const ours = /("name": "(?:three-studio|@three-studio\/[\w-]+)",\s+"version": "|"@three-studio\/[\w-]+": "|ENGINE_VERSION = ')\d[^"']*/g;
  return text.replace(ours, (_held, before: string) => `${before}${version}`);
}

if (import.meta.main) {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const [, , version = ''] = process.argv;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('npm run version:packages <x.y.z>');
  for (const path of numberedFiles(repo)) writeFileSync(join(repo, path), atVersion(readFileSync(join(repo, path), 'utf8'), version));
  console.log(`Every package is at ${version}, and takes the others at ${version}.`);
}
