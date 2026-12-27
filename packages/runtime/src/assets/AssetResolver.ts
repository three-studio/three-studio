import type { AssetId, AssetSettings } from '@three-studio/core';

/**
 * Turns an asset id into a URL the loaders can fetch.
 *
 * The runtime never learns where assets actually live. In the editor the URL is
 * a `studio-asset://` request served by the main process; in an exported web
 * build it is a relative path inside the bundle. Keeping that behind an
 * interface is what lets the same runtime serve both.
 */
export interface AssetResolver {
  /** `null` when the asset is unknown — a scene referencing a deleted file. */
  url: (assetId: AssetId) => string | null;
  /**
   * What the author chose when the file was imported.
   *
   * The scale that turns Unreal's centimetres into metres, the colour space a
   * normal map has to be read in, the gain on a sound effect. Decided once, in
   * the import dialog, written into the sidecar, and applied here — so a model
   * is the size it was imported at in the editor, in play mode and in an
   * exported build alike. And what the file's own bytes said then: how an image
   * stores light, which finding out here would take a second fetch.
   *
   * It says the asset's kind too, and so which loader reads its file: `null`,
   * for an asset that is unknown, is a file nothing loads.
   */
  settings: (assetId: AssetId) => AssetSettings | null;
}

/** Used when no project is open; every lookup misses. */
export const NULL_ASSET_RESOLVER: AssetResolver = { url: () => null, settings: () => null };

/** The extension of a URL, lowercased, with any query or fragment dropped. */
export function extensionOf(url: string): string {
  const path = url.split(/[?#]/)[0] ?? url;
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase();
}
