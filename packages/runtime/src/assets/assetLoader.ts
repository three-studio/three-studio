import type { AssetId, AssetKind, AssetSettings } from '@three-studio/core';

/** An asset's file, and what the project says of it. */
export interface AssetSource {
  readonly assetId: AssetId;
  readonly url: string;
  readonly settings: AssetSettings;
}

/** How the files of a kind become what a world uses of them: a sound decoded, say. */
export interface AssetLoaderDefinition<T> {
  readonly id: AssetKind;
  /**
   * A file's value, or `null` when it cannot be used, which is final: it is not
   * read again until the asset is invalidated. A rejection is said, forgotten,
   * and tried again by the next hold — a file still being written, a network.
   */
  load(source: AssetSource): Promise<T | null>;
  /** About what a value holds in memory. */
  bytes(value: T): number;
  /** Whether a scene that names the asset reads it before it starts. Every one does, unless this says no. */
  ahead?(settings: AssetSettings): boolean;
  /** Bytes its values may keep with nothing holding them, apart from the cache's own budget. */
  readonly idleBudgetBytes?: number;
}

/**
 * A kind's loader, as its values are asked for: `cache.hold(clipLoader, id)`.
 *
 * `T` appears only in what it gives, so any loader is an `AssetLoader<unknown>`:
 * what the registry holds, and the cache, which counts and evicts entries whose
 * values it could not name.
 */
export interface AssetLoader<T> {
  readonly id: AssetKind;
  readonly idleBudgetBytes: number | undefined;
  ahead(settings: AssetSettings): boolean;
  /** Reads `source` for `entry`, the cache's record of it, and says about what the value holds. Rejects as `load` does. */
  read(entry: object, source: AssetSource): Promise<number>;
  /** What was read for `entry`: `null` for a file that cannot be used, and for a read that failed. */
  valueOf(entry: object): Promise<T | null>;
}

export function defineAssetLoader<T>(definition: AssetLoaderDefinition<T>): AssetLoader<T> {
  // Here rather than on the entry, which would have to forget what the value
  // is, and whoever asks for it to assert it back.
  const values = new WeakMap<object, Promise<T | null>>();
  return {
    id: definition.id,
    idleBudgetBytes: definition.idleBudgetBytes,
    ahead: (settings) => definition.ahead?.(settings) ?? true,
    read(entry, source) {
      const value = definition.load(source);
      const read = value.then((made) => (made === null ? 0 : definition.bytes(made)));
      // Heard after `read`, and so after the cache has: a holder told that a
      // read failed may ask again at once, and must not be given it back.
      values.set(entry, read.then(() => value, () => null));
      return read;
    },
    valueOf: (entry) => values.get(entry) ?? Promise.resolve(null),
  };
}
