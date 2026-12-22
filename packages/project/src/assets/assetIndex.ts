import {
  applyAssetChange,
  emptyManifest,
  sameData,
  type AssetChange,
  type AssetEntry,
  type AssetManifest,
  type CoreRegistries,
} from '@three-studio/core';
import { makeCopy, type MissingCopy } from '../copies/importedAssets';
import type { Stamp } from '../projectIndex';
import { readLibraryTexts } from './assetLibraries';
import {
  assetFileAt,
  openAssetReader,
  readAsset,
  walkAssets,
  type AssetFile,
  type AssetReader,
  type AssetReading,
} from './assetScan';

/** What a window needs of the project's assets to show them. */
export interface AssetSnapshot {
  readonly manifest: AssetManifest;
  /** Each library document as its file's text, by kind, then by asset id. */
  readonly documents: Record<string, Record<string, string>>;
}

/**
 * What is in `assets/`, held in memory for as long as its project is open, and
 * the one queue of whatever writes there.
 *
 * The queue is what makes a look safe. A look adopts the files that have no
 * sidecar and deletes the sidecars that have no file; run between the two
 * renames of a move, or between an import's sidecar and its file, it took the
 * one for an orphan and deleted it, its id with it.
 *
 * The disk stays the truth: what the Finder, git or a text editor changed is
 * found by the next `rescan`, and nothing here outlives the process but the
 * cache of what was read (`FileIndex`).
 */
export interface AssetIndex {
  /** As it stands, with every library document's text; walks only the first time. */
  snapshot(): Promise<AssetSnapshot>;
  /** Looks at `assets/` again, and holds what differs. */
  rescan(): Promise<AssetManifest>;
  /** `rescan`, then until no copy is left to make: for whoever ships what an asset is loaded through. */
  settled(): Promise<AssetManifest>;
  /** Writes in its turn, then holds what it wrote, each asset with its copy. */
  change(work: () => Promise<AssetChange>): Promise<void>;
  /** Writes in its turn, for the `rescan` that follows to find: an import's files, a script. */
  write<T>(work: () => Promise<T>): Promise<T>;
}

/** An asset read and not held yet: the copy it is loaded through is still to make. */
interface Waiting {
  readonly entry: AssetEntry;
  readonly sidecar: Stamp | null;
  readonly missing: MissingCopy;
}

type Read = Extract<AssetReading, { kind: 'asset' }>;

export function createAssetIndex(given: { readonly registries: CoreRegistries; readonly projectPath: string }): AssetIndex {
  const { registries, projectPath } = given;

  /** The tail of the queue. Never rejects: a change that threw must not take down those queued behind it. */
  let tail: Promise<unknown> = Promise.resolve();
  const turn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  };

  /** Opened by the first turn, and kept: what a look read is not read again by the next. */
  let reader: AssetReader | null = null;
  const opened = async (): Promise<AssetReader> => (reader ??= await openAssetReader(registries, projectPath));

  /** `null` until the first look. */
  let manifest: AssetManifest | null = null;
  /**
   * The sidecar each entry held was read from. The file's own stamp is on the
   * entry; an entry with none here — moved since — is read again by the next
   * look, which finds it the same and keeps the object.
   */
  const readFrom = new WeakMap<AssetEntry, Stamp>();
  /** By path. Replaced whole, never changed in place, as `manifest` is: who reads it outside a turn never sees half a look. */
  let waiting: ReadonlyMap<string, Waiting> = new Map();

  /** The copy being made, until its asset is held. */
  let making: Promise<void> | null = null;

  /*
   * One copy at a time, out of the queue: an 8192-square image takes the better
   * part of a second, and a material saved meanwhile waits for none of it. The
   * asset takes a turn of its own once its copy is there, so nobody is told of
   * it before: a window would load the source only to drop it a second later.
   */
  const makeNext = (): void => {
    const [next] = waiting;
    if (making !== null || next === undefined) return;
    const [path, asset] = next;
    making = makeCopy(asset.missing)
      .then((importedPath) =>
        turn(async () => {
          // Moved, removed or given other settings meanwhile: it waits again
          // under what it is now, or for nothing.
          if (manifest === null || waiting.get(path) !== asset) return;
          const left = new Map(waiting);
          left.delete(path);
          const entry = { ...asset.entry, importedPath };
          if (asset.sidecar !== null) readFrom.set(entry, asset.sidecar);
          hold({ ...manifest, assets: placed(manifest.assets, [entry]) }, left);
        }),
      )
      .finally(() => {
        making = null;
        makeNext();
      });
  };

  /** Until none of these is waiting for its copy; every asset, without a list. */
  const untilMade = async (paths?: readonly string[]): Promise<void> => {
    while (making !== null && (paths === undefined ? waiting.size > 0 : paths.some((path) => waiting.has(path)))) {
      await making;
    }
  };

  const hold = (next: AssetManifest, left: ReadonlyMap<string, Waiting>): AssetManifest => {
    manifest = next;
    waiting = left;
    makeNext();
    return next;
  };

  /** What an asset just read is held as: the entry already held, when nothing it says has moved. */
  const kept = (held: AssetEntry | undefined, { entry, sidecar }: Read): AssetEntry => {
    const same = held !== undefined && sameData(held, entry) ? held : entry;
    if (sidecar !== null) readFrom.set(same, sidecar);
    return same;
  };

  /** An asset left waiting for its copy; one waiting for this very copy already goes on waiting for it. */
  const waitingFor = (path: string, { entry, sidecar }: Read, missing: MissingCopy): Waiting => {
    const already = waiting.get(path);
    return already?.missing.target === missing.target && sameData(already.entry, entry) ? already : { entry, sidecar, missing };
  };

  /** Whether an entry held is still what its file and its sidecar say, by their stamps alone. */
  const stands = (held: AssetEntry, { stamp, sidecar }: AssetFile): boolean => {
    const read = readFrom.get(held);
    return (
      read !== undefined &&
      sidecar !== null &&
      read.mtimeMs === sidecar.mtimeMs &&
      read.size === sidecar.size &&
      held.modifiedAt === stamp.mtimeMs &&
      held.sizeBytes === stamp.size
    );
  };

  /**
   * Everything `assets/` holds, read where it has moved since the last look.
   *
   * The first look makes the copies it finds missing in line: the window asks
   * for its manifest once, and an asset left out of it would be reported as a
   * broken reference. After that, an asset whose copy is missing keeps the
   * entry it had, or is not listed, until its copy is made.
   */
  const look = async (): Promise<AssetManifest> => {
    const from = await opened();
    const before = manifest;
    const byPath = new Map(before?.assets.map((entry) => [entry.path, entry]));
    const byId = new Map(before?.assets.map((entry) => [entry.id, entry]));
    const { files, folders } = await walkAssets(from);

    const after: AssetManifest = { ...emptyManifest(), folders: [...folders] };
    const left = new Map<string, Waiting>();
    for (const file of files) {
      const standing = byPath.get(file.path);
      if (standing !== undefined && file.sidecar !== null && stands(standing, file)) {
        // Asked of the indexes all the same: they keep what a look asks for.
        from.sidecars.reuse(file.path, file.sidecar);
        from.sizes.reuse(file.path, file.stamp);
        after.assets.push(standing);
        continue;
      }
      const reading = await readAsset(from, file);
      if (reading === null) continue;
      if (reading.kind === 'refused') {
        after.refused.push(reading.file);
        continue;
      }
      const held = byId.get(reading.entry.id);
      if (reading.missing === null) {
        after.assets.push(kept(held, reading));
      } else if (before === null) {
        const importedPath = await makeCopy(reading.missing);
        after.assets.push(kept(undefined, { ...reading, entry: { ...reading.entry, importedPath } }));
      } else {
        left.set(file.path, waitingFor(file.path, reading, reading.missing));
        if (held !== undefined) after.assets.push(held);
      }
    }
    after.refused.sort(byRefusedPath);
    await Promise.all([from.sidecars.save(), from.sizes.save()]);
    return hold(after, left);
  };

  /** Holds what a change did, reading the files it wrote and no other. */
  const take = async (change: AssetChange): Promise<void> => {
    if (manifest === null) return void (await look());
    const from = await opened();
    const left = new Map(waiting);
    const paths = new Set(change.read);
    for (const path of change.removed) left.delete(path);
    // One still waiting for its copy is in no manifest to be moved in: it is
    // read where it now is.
    for (const move of change.moved) if (left.delete(move.from)) paths.add(move.to);

    const moved = applyAssetChange(manifest, change);
    const byId = new Map(moved.assets.map((entry) => [entry.id, entry]));
    const read: AssetEntry[] = [];
    for (const path of paths) {
      left.delete(path);
      const file = await assetFileAt(from, path);
      const reading = file === null ? null : await readAsset(from, file);
      if (reading?.kind !== 'asset') continue;
      if (reading.missing === null) read.push(kept(byId.get(reading.entry.id), reading));
      else left.set(path, waitingFor(path, reading, reading.missing));
    }
    hold({ ...moved, assets: placed(moved.assets, read) }, left);
  };

  /** Runs what writes; when it throws half-way, what it did is looked for before the error goes on. */
  const written = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (cause) {
      await look().catch(() => undefined);
      throw cause;
    }
  };

  /** A look still waiting its turn, which serves whoever asks for one meanwhile. */
  let coming: Promise<AssetManifest> | null = null;
  const rescan = (): Promise<AssetManifest> =>
    (coming ??= turn(() => {
      coming = null;
      return look();
    }));

  return {
    snapshot: () =>
      turn(async () => {
        const held = manifest ?? (await look());
        return { manifest: held, documents: await readLibraryTexts(registries, projectPath, held) };
      }),
    rescan,
    async settled() {
      const found = await rescan();
      await untilMade();
      return manifest ?? found;
    },
    async change(work) {
      const paths = await turn(async () => {
        const change = await written(work);
        await take(change);
        return change.read;
      });
      await untilMade(paths);
    },
    write: (work) => turn(() => written(work)),
  };
}

/** The entries with these in the place of those of their ids; a new one goes last. */
function placed(entries: readonly AssetEntry[], read: readonly AssetEntry[]): AssetEntry[] {
  const byId = new Map(read.map((entry) => [entry.id, entry]));
  const assets = entries.map((entry) => {
    const now = byId.get(entry.id);
    byId.delete(entry.id);
    return now ?? entry;
  });
  return [...assets, ...byId.values()];
}

function byRefusedPath(a: { readonly path: string }, b: { readonly path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}
