import { access, readdir } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssetError } from '../assets/assetFiles';

/*
 * What `npm run build:web` makes, as the app finds it: the player every game
 * runs on, and whatever a module builds for itself.
 */

/** Something built before the app runs, and where to look for it. */
export interface Prebuilt {
  /** Its folder in the app's resources, as `electron-builder.yml` ships it. */
  packaged: string;
  /** Its folder in the workspace, from the repository's root. */
  workspace: string;
  /** The file that says the folder holds a build. */
  marker: string;
  /**
   * The file that asks, by its `import.meta.url`, when its package builds the
   * thing for itself: installed from npm, there is neither an app's resources
   * nor a workspace above, and what was built is in the package's own `dist/`,
   * alone there or in the folder `packaged` names.
   */
  askedFrom?: string;
  /** What to say when no folder does. */
  missing: string;
}

/**
 * Locates something prebuilt.
 *
 * Packaged it sits in the app's resources; in development it is the workspace
 * build, found by walking up from the app path so the answer does not depend on
 * which directory the dev server was started from. A package that builds it for
 * itself holds it wherever that package is.
 */
export async function findPrebuilt(
  searchRoots: readonly string[],
  { packaged, workspace, marker, askedFrom, missing }: Prebuilt,
): Promise<string> {
  const candidates = [
    ...searchRoots.flatMap((root) => [join(root, packaged), ...ancestors(root).map((dir) => join(dir, workspace))]),
    ...(askedFrom === undefined ? [] : (await ownBuild(dirname(fileURLToPath(askedFrom)))).flatMap((dist) => [join(dist, packaged), dist])),
  ];

  for (const candidate of candidates) {
    try {
      const entries = await readdir(candidate);
      if (entries.includes(marker)) return candidate;
    } catch {
      // Not here; try the next one.
    }
  }

  throw new AssetError(missing);
}

/** The prebuilt player, which whoever delivers a game finds the same way. `askedFrom`, for a package that holds one: see `Prebuilt`. */
export function findPlayer(searchRoots: readonly string[], askedFrom?: string): Promise<string> {
  return findPrebuilt(searchRoots, {
    packaged: 'player',
    workspace: join('apps', 'player', 'dist'),
    marker: 'index.html',
    ...(askedFrom === undefined ? {} : { askedFrom }),
    missing:
      'The web player has not been built. Run `npm run build --workspace @three-studio/player`.',
  });
}

/**
 * The `dist/` a folder is in: the one beside the first `package.json` above it.
 *
 * None for a folder of the sources. In the workspace that `dist/` is what the
 * packages were last built as, and a player nobody built since would have been
 * delivered from there without a word, where the answer is to build it.
 */
async function ownBuild(from: string): Promise<string[]> {
  for (const dir of ancestors(from)) {
    const manifest = join(dir, 'package.json');
    if (await access(manifest).then(() => true, () => false)) {
      const dist = join(dir, 'dist');
      return `${from}${sep}`.startsWith(`${dist}${sep}`) ? [dist] : [];
    }
  }
  return [];
}

function ancestors(from: string): string[] {
  const list: string[] = [];
  let current = resolve(from);
  for (let depth = 0; depth < 8; depth++) {
    list.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return list;
}
