import { ASSETS_DIR, ASSET_META_SUFFIX, type AssetManifest } from '@three-studio/core';

/**
 * What one write did to `assets/`, by path: what lets the index follow it
 * without looking at the folder again, and tell the difference it made.
 *
 * Only what wrote can say it. Deleting a model takes the companion files named
 * *inside* it; moving one carries them along, then prunes whatever folders it
 * emptied.
 *
 * Asset paths are relative to the project root, folders to `assets/` — the same
 * two frames `AssetEntry.path` and `AssetEntry.folder` use, so applying a change
 * is a substitution and never a recomputation.
 */
export interface AssetChange {
  /** Files that moved and kept their identity: the sidecar travels with them. */
  moved: readonly { from: string; to: string }[];
  /** Files that are gone, companions included. */
  removed: readonly string[];
  addedFolders: readonly string[];
  removedFolders: readonly string[];
  /**
   * Files whose bytes or sidecar were written: what the change cannot say of
   * them — an id, a hash, a size — is read back from the disk.
   */
  read: readonly string[];
}

/** A folder made or renamed: the change, and the path it got. */
export interface FolderChange extends AssetChange {
  readonly folder: string;
}

export function emptyAssetChange(): AssetChange {
  return { moved: [], removed: [], addedFolders: [], removedFolders: [], read: [] };
}

/**
 * The manifest as it stands after a change, without touching the disk.
 *
 * Order is preserved — the scan returns assets in walk order and the panel sorts
 * for itself, so a moved entry stays where it was rather than jumping to the end
 * of the list under the reader's cursor.
 *
 * A `from` naming an asset the manifest does not hold is ignored rather than
 * inserted: the manifest is a cache of the disk, and inventing an entry out of a
 * path would be inventing an id, a hash and a size with it. A sidecar refused
 * goes where its file does, as the listed ones do.
 */
export function applyAssetChange(manifest: AssetManifest, change: AssetChange): AssetManifest {
  const gone = new Set(change.removed);
  const destination = new Map(change.moved.map((move) => [move.from, move.to]));

  const assets = manifest.assets
    .filter((asset) => !gone.has(asset.path))
    .map((asset) => {
      const to = destination.get(asset.path);
      if (to === undefined) return asset;
      return { ...asset, path: to, folder: folderOf(to) };
    });

  const removedFolders = new Set(change.removedFolders);
  const folders = [
    ...manifest.folders.filter((folder) => !removedFolders.has(folder)),
    ...change.addedFolders.filter((folder) => !manifest.folders.includes(folder)),
  ].sort();

  const assetOf = (path: string): string => path.slice(0, -ASSET_META_SUFFIX.length);
  const refused = manifest.refused
    .filter((file) => !gone.has(assetOf(file.path)))
    .map((file) => {
      const to = destination.get(assetOf(file.path));
      return to === undefined ? file : { ...file, path: `${to}${ASSET_META_SUFFIX}` };
    });

  return { ...manifest, assets, folders, refused };
}

/** The `folder` an asset at this project-relative path belongs to. */
function folderOf(path: string): string {
  const inside = path.startsWith(`${ASSETS_DIR}/`) ? path.slice(ASSETS_DIR.length + 1) : path;
  const cut = inside.lastIndexOf('/');
  return cut === -1 ? '' : inside.slice(0, cut);
}
