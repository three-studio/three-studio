import {
  BUILD_FORMAT_VERSION,
  type AssetEntry,
  type AssetKind,
  type BuildManifest,
  type BuildScene,
  type LibraryValues,
  type SettingsJson,
} from '@three-studio/core';

/**
 * One asset a build carries as a file, and where the player finds it.
 *
 * The path is the caller's, relative to `build.json`: an export names a file by
 * its content, a device launch by the asset's id, and the manifest only has to
 * repeat it.
 */
export interface ShippedAsset {
  entry: AssetEntry;
  path: string;
}

/** Everything a caller has decided to ship, and where it put it. */
export interface ManifestContents {
  title: string;
  /** The player's modules it runs on, in the player's order; `null` for every one. */
  modules: readonly string[] | null;
  settings: SettingsJson;
  /** Entry point first; the rest ship for a script to load later. */
  scenes: readonly BuildScene[];
  assets: readonly ShippedAsset[];
  /** The documents, each as the JSON of its file. */
  libraries: LibraryValues;
  /** The path of each file a kind's assets ship as, relative to `build.json`. */
  bundles: ReadonlyMap<AssetKind, string>;
}

/**
 * What `build.json` says about what a build ships.
 *
 * The one place it is said. An export and a device launch choose differently —
 * one ships what its scenes reach and names files by their content, the other
 * ships everything under the asset's id — and the player cannot tell them
 * apart, so what a field means has to be decided once. Two literals kept in
 * step by hand is how the script build result lost a field on one side.
 *
 * Typed against `BuildManifest` in core: the reader is a browser and the writer
 * is the main process, so nothing but a shared declaration keeps them in step.
 * What each field means is on that type; what is decided here is below.
 *
 * **The same bytes for the same project, on any machine.** Every table is
 * filled in id order, and those by kind in the kinds'. They used to follow the
 * order the asset scan met the files in, which is whatever order the volume
 * lists a folder in — so the same project exported on two machines, or after a
 * copy, showed a diff in a build that had not changed. The scenes keep the
 * caller's order, which means something: the first is where the game starts.
 */
export function assembleManifest(contents: ManifestContents): BuildManifest {
  return {
    formatVersion: BUILD_FORMAT_VERSION,
    title: contents.title,
    modules: contents.modules,
    settings: contents.settings,
    scenes: contents.scenes.map(({ id, name, path }) => ({ id, name, path })),
    assets: sortedRecord(contents.assets.map(({ entry, path }) => [entry.id, path])),
    assetSettings: sortedRecord(contents.assets.map(({ entry }) => [entry.id, entry.settings])),
    libraries: sortedRecord(
      Object.entries(contents.libraries)
        .filter(([, documents]) => Object.keys(documents).length > 0)
        .map(([kind, documents]) => [kind, sortedRecord(Object.entries(documents))]),
    ),
    bundles: sortedRecord(contents.bundles),
  };
}

/**
 * A table as the record a manifest holds, its keys in code-unit order: the same
 * on every machine, whatever its locale.
 *
 * Through `Object.fromEntries`, which defines each key as its own: a material
 * whose id were `__proto__` would otherwise be taken as the object's prototype.
 */
function sortedRecord<T>(entries: Iterable<readonly [string, T]>): Record<string, T> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
