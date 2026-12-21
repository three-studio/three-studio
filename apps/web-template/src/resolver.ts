import {
  BUILD_LAYOUT,
  decodeAssetSettings,
  idMapOf,
  isAssetId,
  unwrap,
  type AssetId,
  type AssetSettings,
  type AssetSettingsJson,
  type CoreRegistries,
  type Diagnostic,
  type TextureEncoding,
} from '@three-studio/core';
import type { AssetResolver } from '@three-studio/runtime/assets/AssetResolver';

/**
 * What each asset of the build was imported with, read by this player's
 * registries: the manifest carries them as JSON, as the bridge does, and only
 * a kind's definition can read them. A value its kind refuses stops the game,
 * named, as a refused setting does — a model loaded at its file's own scale
 * would be a build that does not look like the editor, with nothing saying why.
 */
export function readAssetSettings(
  registries: CoreRegistries,
  json: Readonly<Record<string, AssetSettingsJson>>,
): ReadonlyMap<AssetId, AssetSettings> {
  const settings = new Map<AssetId, AssetSettings>();
  const faults: Diagnostic[] = [];
  for (const [id, value] of idMapOf(json, isAssetId)) {
    const decoded = decodeAssetSettings(registries, value, ['assetSettings', id]);
    if (decoded.ok) settings.set(id, decoded.value);
    else faults.push(...decoded.diagnostics);
  }
  return faults.length === 0 ? settings : unwrap({ ok: false, diagnostics: faults }, BUILD_LAYOUT.manifest);
}

/**
 * The build's assets for its cache: each one's URL off the manifest — through
 * `resolve`, so the build runs from a subdirectory as happily as from a root,
 * and from wherever the `<base>` an export can carry points —, the images'
 * encodings the exporter wrote down, and the settings read above.
 */
export function buildResolver(
  resolve: (path: string) => string,
  paths: Readonly<Record<string, string>>,
  encodings: Readonly<Record<string, TextureEncoding>>,
  settings: ReadonlyMap<AssetId, AssetSettings>,
): AssetResolver {
  return {
    url: (assetId) => {
      const path = paths[assetId];
      return path === undefined ? null : resolve(path);
    },
    // `null` means "the extension knows", which is true of everything the
    // exporter did not have to write down.
    encoding: (assetId) => encodings[assetId] ?? null,
    // `null` means "use the format's defaults": an asset the build does not
    // list.
    settings: (assetId) => settings.get(assetId) ?? null,
  };
}
