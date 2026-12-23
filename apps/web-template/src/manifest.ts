import {
  BUILD_LAYOUT,
  decodeAssetSettings,
  decodeBuildManifest,
  decodeJson,
  decodeLibraries,
  decodeProjectSettings,
  idMapOf,
  isAssetId,
  unwrap,
  type AssetId,
  type AssetSettings,
  type AssetSettingsJson,
  type BuildManifest,
  type CoreRegistries,
  type Diagnostic,
  type Libraries,
  type SettingsValues,
} from '@three-studio/core';

/*
 * `build.json`, read by the player: its structure first, then what only this
 * player's registries can read of it.
 *
 * Whatever is refused stops the game, named under the file and at its place. A
 * half uploaded folder or a page a server answered in the manifest's place used
 * to be taken as it came, and failed on the first field read off it. A kind or a
 * setting no part registers is passed by: its module is not in this player to
 * draw what it says.
 */

/** A build as its player runs it: the manifest, and its parts read by the registries. */
export interface Build {
  readonly manifest: BuildManifest;
  readonly settings: SettingsValues;
  readonly assetSettings: ReadonlyMap<AssetId, AssetSettings>;
  readonly libraries: Libraries;
}

/** The build `text` describes, `build.json` as it was fetched. Throws, naming the file and each fault, when it does not read. */
export function readBuild(registries: CoreRegistries, text: string): Build {
  const json = unwrap(decodeJson(text), BUILD_LAYOUT.manifest);
  const manifest = unwrap(decodeBuildManifest(json), BUILD_LAYOUT.manifest);
  return {
    manifest,
    settings: unwrap(decodeProjectSettings(registries, manifest.settings), BUILD_LAYOUT.manifest),
    assetSettings: readAssetSettings(registries, manifest.assetSettings),
    libraries: unwrap(decodeLibraries(registries, manifest.libraries, ['libraries']), BUILD_LAYOUT.manifest),
  };
}

/**
 * What each asset of the build was imported with: the manifest carries them as
 * JSON, as the bridge does, and only a kind's definition can read them. Each
 * fault of each asset is said, since a model loaded at its file's own scale
 * would be a build that does not look like the editor, with nothing saying why.
 */
function readAssetSettings(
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
