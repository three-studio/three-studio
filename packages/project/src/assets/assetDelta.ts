import { sameData, type AssetDelta, type AssetEntry, type AssetId, type AssetManifest, type CoreRegistries } from '@three-studio/core';

/** What a delta says that a comparison answers: all of it but its number and its documents' texts. */
export type AssetDifference = Pick<AssetDelta, 'entries' | 'removed' | 'folders' | 'refused' | 'reloaded'>;

/**
 * What differs between two states of a project's assets, by id; `null` when
 * nothing does.
 *
 * Every delta is made here, whatever moved the manifest: a window's call, an
 * import, a copy just made, a look at the disk. An entry whose object is the
 * same is not compared: three thousand are walked for a change to one.
 *
 * @param naming Assets to load again with nothing of their own changed: a model
 *   that draws a file beside it (`assetsNaming`).
 */
export function differenceOf(
  registries: CoreRegistries,
  before: AssetManifest,
  after: AssetManifest,
  naming: readonly AssetId[] = [],
): AssetDifference | null {
  const known = new Map(before.assets.map((entry) => [entry.id, entry]));
  const entries: AssetEntry[] = [];
  const loadedAgain = new Set<AssetId>(naming);
  for (const entry of after.assets) {
    const held = known.get(entry.id);
    known.delete(entry.id);
    if (held === entry || sameData(held, entry)) continue;
    entries.push(entry);
    if (held !== undefined && loadsAnew(registries, held, entry)) loadedAgain.add(entry.id);
  }
  const reloaded = [...loadedAgain];
  const removed = [...known.keys()];
  const folders = sameData(before.folders, after.folders) ? null : after.folders;
  const refused = sameData(before.refused, after.refused) ? null : after.refused;
  if (entries.length + removed.length + reloaded.length === 0 && folders === null && refused === null) return null;
  return { entries, removed, folders, refused, reloaded };
}

/** Whether an asset's file was written, by what a stat and its sidecar say of it: its bytes are not looked at. */
export function rewritten(held: AssetEntry | undefined, entry: AssetEntry): boolean {
  return held?.hash !== entry.hash || held.modifiedAt !== entry.modifiedAt || held.sizeBytes !== entry.sizeBytes;
}

/**
 * Whether what was loaded of an asset is no longer what it is: its file, the
 * copy it is loaded through, or its settings. Not a move, and nothing of a
 * library's: its documents follow by their texts.
 */
function loadsAnew(registries: CoreRegistries, held: AssetEntry, entry: AssetEntry): boolean {
  if (registries.assetKinds.get(entry.kind)?.library !== undefined) return false;
  return rewritten(held, entry) || held.importedPath !== entry.importedPath || !sameData(held.settings, entry.settings);
}
