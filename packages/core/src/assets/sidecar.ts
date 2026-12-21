import { checks, RecordReader, shown, versionRefusal, type Check, type DecodePath, type Decoded } from '../decoded';
import { fixedId, isAssetKindId, type AssetId, type Id } from '../ids';
import { isRecord } from '../conform';
import type { CoreRegistries } from '../registries';
import type { AssetSettings } from './kind';
import { ASSET_META_VERSION, decodeByKind, type AssetMeta } from './schema';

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
  const kind = meta.read('kind', kindText);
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
      `the ${shown(definition.id)} kind written at version ${kindVersion}; this build reads version ${definition.version} and does not convert it`,
    );
  }
  const settings = meta.decode('settings', definition.decode);
  if (settings === undefined) return meta.refused();
  return meta.done({ known: true, meta: { version, id, kind: definition.id, kindVersion, importedAt, hash, settings } });
}

/** An asset kind's id as a file writes it. */
const kindText: Check<Id<'assetKind'>> = { expected: 'an asset kind', is: isAssetKindId, standIn: fixedId('assetKind', '(refused)') };
