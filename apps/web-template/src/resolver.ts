import type { AssetId, AssetSettings } from '@three-studio/core';
import type { AssetResolver } from '@three-studio/runtime/assets/AssetResolver';

/**
 * The build's assets for its cache: each one's URL off the manifest — through
 * `resolve`, so the build runs from a subdirectory as happily as from a root,
 * and from wherever the `<base>` an export can carry points —, and what each was
 * imported with, which says how an image stores light when its name cannot.
 */
export function buildResolver(
  resolve: (path: string) => string,
  paths: Readonly<Record<string, string>>,
  settings: ReadonlyMap<AssetId, AssetSettings>,
): AssetResolver {
  return {
    url: (assetId) => {
      const path = paths[assetId];
      return path === undefined ? null : resolve(path);
    },
    // `null` means "use the format's defaults": an asset the build does not
    // list.
    settings: (assetId) => settings.get(assetId) ?? null,
  };
}
