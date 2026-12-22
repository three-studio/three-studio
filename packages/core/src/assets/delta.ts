import {
  RecordReader,
  checked,
  checks,
  decodeRefusedFile,
  listDecoder,
  listOf,
  orNull,
  recordDecoder,
  type Decoded,
  type DecodePath,
  type RefusedFile,
} from '../decoded';
import type { AssetId } from '../ids';
import {
  decodeAssetEntryJson,
  decodeAssetManifestJson,
  emptyManifest,
  type AssetEntry,
  type AssetEntryJson,
  type AssetManifest,
  type AssetManifestJson,
} from './schema';

/*
 * What a project says of its assets: the whole of them once, as a window opens,
 * then each change as the difference it made.
 *
 * The manifest of three thousand assets is over a megabyte, and it used to
 * cross again after every import, new document and new script, to the one
 * window that had asked: any other went on showing what it opened with. A
 * delta is a few hundred bytes, and goes to every window alike.
 */

/** Library documents as their files' texts, by kind, then by asset id; a kind with none is left out. */
export type LibraryTexts = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * What differs between two states of a project's assets.
 *
 * By id and in whole entries, not as the gestures that led there: a move, new
 * settings and a file exported again are one rule, whether a window asked for
 * them or a look at the disk found them.
 */
export interface AssetDelta<E = AssetEntry> {
  /**
   * The state it leads to: the last one's successor. Electron orders no event
   * against a reply, so a reply names the state its call led to by this number,
   * and a window that has reached it applies no delta twice.
   */
  readonly number: number;
  /** Added, or changed in anything, whole. */
  readonly entries: readonly E[];
  readonly removed: readonly AssetId[];
  /** Every folder, when one came or went. */
  readonly folders: readonly string[] | null;
  /** Every refused sidecar, when that list moved. */
  readonly refused: readonly RefusedFile[] | null;
  /** The text of each library document added or written. */
  readonly documents: LibraryTexts;
  /** What every cache and world loads again: said here, so that no window works it out. */
  readonly reloaded: readonly AssetId[];
}

/** The project's assets as they stand at a number: what a window opens with. */
export interface AssetSnapshot<M = AssetManifest> {
  readonly number: number;
  readonly manifest: M;
  readonly documents: LibraryTexts;
}

/** What a folder made or renamed answers: the state it led to, and its path under `assets/`, a name taken being suffixed. */
export interface AssetFolderChange {
  readonly number: number;
  readonly folder: string;
}

/** A delta as the bridge carries it: each entry's settings JSON, read by their kind where the registries are. */
export type AssetDeltaJson = AssetDelta<AssetEntryJson>;

/** A snapshot as the bridge carries it. */
export type AssetSnapshotJson = AssetSnapshot<AssetManifestJson>;

/**
 * The manifest as it stands after a delta: applied by the project that made it
 * and by every window, so that what the one holds is what the others do.
 *
 * An entry keeps its place, and the object it was when the delta does not hold
 * it; a new one goes last. The panel sorts for itself, so a moved asset does
 * not jump to the end of a list under the reader's cursor.
 */
export function applyAssetDelta(
  manifest: AssetManifest,
  { entries, removed, folders, refused }: Pick<AssetDelta, 'entries' | 'removed' | 'folders' | 'refused'>,
): AssetManifest {
  const gone = new Set(removed);
  const changed = new Map(entries.map((entry) => [entry.id, entry]));
  const assets: AssetEntry[] = [];
  for (const asset of manifest.assets) {
    if (gone.has(asset.id)) continue;
    assets.push(changed.get(asset.id) ?? asset);
    changed.delete(asset.id);
  }
  return {
    ...manifest,
    assets: [...assets, ...changed.values()],
    folders: folders === null ? manifest.folders : [...folders],
    refused: refused === null ? manifest.refused : [...refused],
  };
}

const strings = checked(listOf(checks.string));
const decodeAssetIds = checked(listOf(checks.assetId));
const decodeEntries = listDecoder(decodeAssetEntryJson);
const decodeRefused = listDecoder(decodeRefusedFile);
const decodeTexts = recordDecoder(checks.string, recordDecoder(checks.assetId, checked(checks.string)));

/** A delta as a window hears it. */
export function decodeAssetDelta(value: unknown, path: DecodePath = []): Decoded<AssetDeltaJson> {
  const delta = new RecordReader(value, path);
  return delta.done({
    number: delta.read('number', checks.number),
    entries: delta.decode('entries', decodeEntries) ?? [],
    removed: delta.decode('removed', decodeAssetIds) ?? [],
    folders: delta.decode('folders', orNull(strings)) ?? null,
    refused: delta.decode('refused', orNull(decodeRefused)) ?? null,
    documents: delta.decode('documents', decodeTexts) ?? {},
    reloaded: delta.decode('reloaded', decodeAssetIds) ?? [],
  });
}

/** What a window opens with, as it receives it. */
export function decodeAssetSnapshot(value: unknown, path: DecodePath = []): Decoded<AssetSnapshotJson> {
  const snapshot = new RecordReader(value, path);
  return snapshot.done({
    number: snapshot.read('number', checks.number),
    manifest: snapshot.decode('manifest', decodeAssetManifestJson) ?? emptyManifest(),
    documents: snapshot.decode('documents', decodeTexts) ?? {},
  });
}

/** A folder's change, as the window that asked for it reads it. */
export function decodeAssetFolderChange(value: unknown, path: DecodePath = []): Decoded<AssetFolderChange> {
  const change = new RecordReader(value, path);
  return change.done({ number: change.read('number', checks.number), folder: change.read('folder', checks.string) });
}
