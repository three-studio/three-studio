import {
  idMapOf,
  isAssetKindId,
  type AssetKind,
  type AssetKindId,
  type CoreRegistries,
  type Registry,
} from '@three-studio/core';

/** How a page loads the one file a kind's assets ship as: a project's scripts, compiled. */
export interface BundleLoaderDefinition {
  readonly id: AssetKind;
  /**
   * What the file at `url` gives a game. Whoever loads it hands it over without
   * knowing what it is: the kind's own part tells it by its class, where it runs
   * it. A rejection is the page's to say.
   */
  load(url: string): Promise<unknown>;
}

/** What `loadBundles` reads of the registries: each kind's loader, and its name for what it says. */
export type BundleRegistries = Pick<CoreRegistries, 'assetKinds'> & {
  readonly bundleLoaders: Registry<AssetKindId, BundleLoaderDefinition>;
};

/**
 * The bundles a build lists, `at` giving the address of each one's file: loaded
 * for its game all at once, by kind.
 *
 * One that fails is said and left out. A scene without its behaviours is worth
 * more than a black page: the geometry, the lights and the camera are all still
 * there to look at. One of a kind nothing here loads stops the game: its module
 * was left out of it, and what else that module does with it.
 */
export async function loadBundles(
  registries: BundleRegistries,
  files: Readonly<Record<string, string>>,
  at: (path: string) => string,
): Promise<ReadonlyMap<AssetKind, unknown>> {
  const bundles = new Map<AssetKind, unknown>();
  const load = async (kind: AssetKindId, path: string): Promise<void> => {
    const name = registries.assetKinds.get(kind)?.label ?? kind;
    const loader = registries.bundleLoaders.get(kind);
    if (loader === undefined) throw new Error(`No module of this game loads its ${name} bundle: export it again.`);
    try {
      bundles.set(loader.id, await loader.load(at(path)));
    } catch (cause) {
      console.error(`[studio] The game's ${name} bundle did not load, and it runs without it:`, cause);
    }
  };
  await Promise.all([...idMapOf(files, isAssetKindId)].map(([kind, path]) => load(kind, path)));
  return bundles;
}
