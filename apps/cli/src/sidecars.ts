import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { ASSETS_DIR, ASSET_META_SUFFIX, type AssetEntry } from '@three-studio/core';

/*
 * The files of a project whose sidecar was not committed with them.
 *
 * Looking at a project gives each a sidecar, and a new id with it: whatever
 * names the one it has on its author's computer names nothing here. It is the
 * likeliest mistake of a checkout, and an export alone would only say that some
 * id is not in the project.
 */

/** The sidecars in `assets/`, by path. Asked before the project is looked at, which writes the missing ones. */
export async function sidecarsIn(projectPath: string): Promise<ReadonlySet<string>> {
  const entries = await readdir(join(projectPath, ASSETS_DIR), { recursive: true, withFileTypes: true }).catch(() => []);
  return new Set(
    entries
      .filter(({ name }) => name.endsWith(ASSET_META_SUFFIX))
      .map(({ parentPath, name }) => relative(projectPath, join(parentPath, name)).split(sep).join('/')),
  );
}

/** The assets that had none, by path, each told with what to do about it. */
export function withoutSidecar(assets: readonly AssetEntry[], sidecars: ReadonlySet<string>): string[] {
  return assets
    .map(({ path }) => path)
    .filter((path) => !sidecars.has(`${path}${ASSET_META_SUFFIX}`))
    .sort()
    .map((path) => `${path} had no sidecar and was given a new id: commit its ${ASSET_META_SUFFIX}.`);
}
