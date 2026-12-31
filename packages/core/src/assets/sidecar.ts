import { checks, RecordReader, shown, versionRefusal, type DecodePath, type Decoded, type RefusedFile } from '../decoded';
import { isAssetKindId, type AssetId, type Id } from '../ids';
import { isRecord } from '../conform';
import type { CoreRegistries } from '../registries';
import type { AssetSettings } from './kind';
import type { ImportSessionState, ImportSessionStateJson, StagedFile, StagedFileJson } from './import/session';
import {
  ASSET_META_VERSION,
  decodeByKind,
  type AssetEntry,
  type AssetEntryJson,
  type AssetManifest,
  type AssetManifestJson,
  type AssetMeta,
} from './schema';

/*
 * A sidecar and an asset's settings decoded by the registered kinds: where the
 * registries are — the main, a window, the player —, never across the bridge.
 */

/**
 * An asset's settings, by the kind registered under their `kind`: one no part
 * registers is one fault, at `kind`, rather than one per field read against
 * another kind's schema.
 */
export function decodeAssetSettings(registries: CoreRegistries, value: unknown, path: DecodePath = []): Decoded<AssetSettings> {
  const kind = isRecord(value) ? value['kind'] : undefined;
  const definition = isAssetKindId(kind) ? registries.assetKinds.get(kind) : undefined;
  return decodeByKind(definition, 'a registered asset kind', value, path);
}

/**
 * A sidecar read: an asset of a kind this build defines, or one of a kind no
 * part registers, which is kept as found — its file and its sidecar untouched,
 * the asset not listed — so that a module removed and added back finds its
 * assets where it left them.
 */
export type SidecarRead =
  | { readonly known: true; readonly meta: AssetMeta }
  | { readonly known: false; readonly id: AssetId; readonly kind: Id<'assetKind'> };

/**
 * A sidecar's text parsed, decoded strictly: its envelope at this build's
 * version, its kind registered at the version its settings were written by,
 * its settings by that kind's schema. Refused, nothing in it is filled or
 * converted, and every fault is named.
 */
export function decodeAssetMeta(registries: CoreRegistries, value: unknown, path: DecodePath = []): Decoded<SidecarRead> {
  if (isRecord(value) && value['version'] !== ASSET_META_VERSION) return versionRefusal(value['version'], ASSET_META_VERSION, path);
  const meta = new RecordReader(value, path);
  const version = meta.read('version', checks.number);
  const id = meta.read('id', checks.assetId);
  const kind = meta.read('kind', checks.assetKind);
  const kindVersion = meta.read('kindVersion', checks.number);
  const importedAt = meta.read('importedAt', checks.number);
  const hash = meta.read('hash', checks.string);
  const definition = registries.assetKinds.get(kind);
  if (definition === undefined) {
    // Not ours to judge: only the kind's owner can read its settings.
    meta.decode('settings', (settings) => ({ ok: true, value: settings }));
    return meta.done({ known: false, id, kind });
  }
  if (meta.has('kindVersion') && kindVersion !== definition.version) {
    meta.refuse(
      'kindVersion',
      'type.version',
      `the ${shown(definition.id)} kind written at version ${kindVersion}; this version reads version ${definition.version} and does not convert it`,
    );
  }
  const settings = meta.decode('settings', definition.decode);
  if (settings === undefined) return meta.refused();
  return meta.done({ known: true, meta: { version, id, kind: definition.id, kindVersion, importedAt, hash, settings } });
}

/**
 * One asset of the manifest, its settings decoded by its kind. An entry whose
 * kind its settings do not carry is refused at `kind`: the two name one thing.
 */
export function readAssetEntry(registries: CoreRegistries, json: AssetEntryJson, path: DecodePath = []): Decoded<AssetEntry> {
  const settings = decodeAssetSettings(registries, json.settings, [...path, 'settings']);
  if (!settings.ok) return settings;
  if (settings.value.kind !== json.kind) {
    return {
      ok: false,
      diagnostics: [{ code: 'field.invalid', message: `expected ${shown(settings.value.kind)}, its settings' kind, found ${shown(json.kind)}`, path: [...path, 'kind'] }],
    };
  }
  return { ok: true, value: { ...json, kind: settings.value.kind, settings: settings.value } };
}

/**
 * The manifest a window receives, each entry's settings decoded by its kind
 * with the window's registries. The main decoded every one of them already, so
 * a refusal here is a defect, or two builds side by side: its asset joins the
 * refused, named, rather than the window being left with no assets at all.
 */
export function readAssetManifest(registries: CoreRegistries, json: AssetManifestJson): AssetManifest {
  const assets: AssetEntry[] = [];
  const refused: RefusedFile[] = [...json.refused];
  for (const entry of json.assets) {
    const read = readAssetEntry(registries, entry);
    if (read.ok) assets.push(read.value);
    else refused.push({ path: entry.path, diagnostics: read.diagnostics });
  }
  return { version: json.version, assets, folders: json.folders, refused };
}

/** A staged file, its settings decoded by its kind; one with none has nothing to decode. */
function readStagedFile(registries: CoreRegistries, json: StagedFileJson, path: DecodePath): Decoded<StagedFile> {
  if (json.settings === null) return { ok: true, value: { ...json, kind: null, settings: null } };
  const settings = decodeAssetSettings(registries, json.settings, [...path, 'settings']);
  return settings.ok ? { ok: true, value: { ...json, kind: settings.value.kind, settings: settings.value } } : settings;
}

/** An import session as the window's dialog reads it: every staged file's settings decoded by its kind. */
export function readImportSession(registries: CoreRegistries, json: ImportSessionStateJson): Decoded<ImportSessionState> {
  const files: StagedFile[] = [];
  for (const [index, file] of json.files.entries()) {
    const read = readStagedFile(registries, file, ['files', index]);
    if (!read.ok) return read;
    files.push(read.value);
  }
  return { ok: true, value: { ...json, files } };
}
