import {
  ASSET_META_SUFFIX,
  applyAssetDelta,
  assertDefined,
  emptyManifest,
  sameData,
  type AssetDelta,
  type AssetEntry,
  type AssetId,
  type AssetManifest,
  type AssetSnapshot,
  type CoreRegistries,
  type RefusedFile,
} from '@three-studio/core';
import { applyAssetChange, type AssetChange } from './assetChange';
import { makeCopy, type MissingCopy } from '../copies/importedAssets';
import type { Stamp } from '../projectIndex';
import { differenceOf, rewritten } from './assetDelta';
import { readLibraryTexts } from './assetLibraries';
import {
  assetFileAt,
  assetsNaming,
  openAssetReader,
  readAsset,
  walkAssets,
  type AssetFile,
  type AssetReader,
  type AssetReading,
} from './assetScan';

/** The project's assets, and the number of the last delta that led there: 1 at the first look, one more at each. */
export interface AssetState {
  readonly number: number;
  readonly manifest: AssetManifest;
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
 *
 * Whatever moves what is held is told as one delta, in order, and an asset only
 * once the copy it is loaded through is there.
 */
export interface AssetIndex {
  /** As it stands, with every library document's text; walks only the first time. */
  snapshot(): Promise<AssetSnapshot>;
  /** Looks at `assets/` again, and tells what differs. */
  rescan(): Promise<AssetState>;
  /** `rescan`, then until no copy is left to make: for whoever ships what an asset is loaded through. */
  settled(): Promise<AssetState>;
  /** Writes in its turn, then tells what it wrote, each asset with its copy; the number it led to. */
  change(work: () => Promise<AssetChange>): Promise<number>;
  /** Writes in its turn, for the `rescan` that follows to find: an import's files, a script. */
  write<T>(work: () => Promise<T>): Promise<T>;
}

/** An asset read and not told yet: the copy it is loaded through is still to make. */
interface Waiting {
  readonly entry: AssetEntry;
  readonly sidecar: Stamp | null;
  readonly missing: MissingCopy;
}

type Read = Extract<AssetReading, { kind: 'asset' }>;

export interface AssetIndexDeps {
  readonly registries: CoreRegistries;
  readonly projectPath: string;
  /** Told each delta, once and in order: the host's (`ProjectHost.onAssetsChanged`). */
  readonly onChanged: (delta: AssetDelta) => void;
}

export function createAssetIndex({ registries, projectPath, onChanged }: AssetIndexDeps): AssetIndex {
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
  let state: AssetState | null = null;
  /**
   * The sidecar each entry held was read from. The file's own stamp is on the
   * entry; an entry with none here — moved since — is read again by the next
   * look, which finds it the same and keeps the object.
   */
  const readFrom = new WeakMap<AssetEntry, Stamp>();
  /** By path. Replaced whole, never changed in place, as `state` is: who reads it outside a turn never sees half a look. */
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
          if (state === null || waiting.get(path) !== asset) return;
          const left = new Map(waiting);
          left.delete(path);
          const entry = { ...asset.entry, importedPath };
          if (asset.sidecar !== null) readFrom.set(entry, asset.sidecar);
          await hold({ ...state.manifest, assets: placed(state.manifest.assets, [entry]) }, left);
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

  /** Whoever hears it failing takes nothing with it: what was written is written, and the next copy is still to make. */
  const tell = (delta: AssetDelta): void => {
    try {
      onChanged(delta);
    } catch (cause) {
      console.error(`The change ${delta.number} to the assets reached nobody:`, cause);
    }
  };

  /**
   * Moves on to what was just read, and tells what differs. The project's own
   * manifest goes through the delta too, by the function every window applies it
   * with: what it holds is what they hold.
   */
  const hold = async (
    after: AssetManifest,
    left: ReadonlyMap<string, Waiting>,
    naming: readonly AssetId[] = [],
  ): Promise<AssetState> => {
    const before = state;
    const difference = before === null ? null : differenceOf(registries, before.manifest, after, naming);
    let delta: AssetDelta | null = null;
    if (before !== null && difference !== null) {
      const known = new Map(before.manifest.assets.map((entry) => [entry.id, entry]));
      const written = difference.entries.filter((entry) => rewritten(known.get(entry.id), entry));
      const documents = await readLibraryTexts(registries, projectPath, written);
      delta = { number: before.number + 1, ...difference, documents };
    }
    const next =
      before === null
        ? { number: 1, manifest: after }
        : delta === null
          ? before
          : { number: delta.number, manifest: applyAssetDelta(before.manifest, delta) };
    state = next;
    waiting = left;
    makeNext();
    if (delta !== null) tell(delta);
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
   *
   * An id is one asset's. Two files whose sidecars hold the same — a folder
   * duplicated in the file manager — are the one already held there, or the
   * first walked, and a sidecar refused, left as found: a new id written into it
   * would strand every reference to a file moved by copying it, then deleting
   * the first.
   */
  const look = async (): Promise<AssetState> => {
    const from = await opened();
    const byPath = new Map(state?.manifest.assets.map((entry) => [entry.path, entry]));
    const byId = new Map(state?.manifest.assets.map((entry) => [entry.id, entry]));
    const { files, folders } = await walkAssets(from);

    const after: AssetManifest = { ...emptyManifest(), folders: [...folders] };
    const read: Read[] = [];
    for (const file of files) {
      const standing = byPath.get(file.path);
      if (standing !== undefined && file.sidecar !== null && stands(standing, file)) {
        // Asked of the indexes all the same: they keep what a look asks for.
        from.sidecars.reuse(file.path, file.sidecar);
        from.sizes.reuse(file.path, file.stamp);
        read.push({ kind: 'asset', entry: standing, sidecar: file.sidecar, missing: null });
        continue;
      }
      const reading = await readAsset(from, file);
      if (reading?.kind === 'refused') after.refused.push(reading.file);
      else if (reading !== null) read.push(reading);
    }

    const owners = ownersOf(read, byId);
    const left = new Map<string, Waiting>();
    /**
     * Files come or changed since they were last read, each once. Read, and not
     * held: an asset waiting for its copy is still held as it was before, and a
     * look that found the copy made took its file for one changed again, and had
     * the models that draw it loaded a second time.
     */
    const changed: string[] = [];
    for (const reading of read) {
      const { id, path } = reading.entry;
      const held = byId.get(id);
      const owner = owners.get(id);
      if (owner !== undefined && owner !== path) {
        after.refused.push(sameId(path, owner));
        continue;
      }
      if (rewritten(waiting.get(path)?.entry ?? held, reading.entry)) changed.push(path);
      if (reading.missing === null) {
        after.assets.push(kept(held, reading));
      } else if (state === null) {
        const importedPath = await makeCopy(reading.missing);
        after.assets.push(kept(undefined, { ...reading, entry: { ...reading.entry, importedPath } }));
      } else {
        left.set(path, waitingFor(path, reading, reading.missing));
        if (held !== undefined) after.assets.push(held);
      }
    }
    after.refused.sort(byRefusedPath);
    // Only of what was held: nothing has loaded a model that has just come.
    const naming = state === null ? [] : await assetsNaming(from, changed, after.assets.filter((entry) => byId.has(entry.id)));
    await Promise.all([from.sidecars.save(), from.sizes.save()]);
    return hold(after, left, naming);
  };

  /** Holds what a change did, reading the files it wrote and no other. */
  const take = async (change: AssetChange): Promise<void> => {
    if (state === null) return void (await look());
    const from = await opened();
    const left = new Map(waiting);
    const paths = new Set(change.read);
    for (const { from: old, to } of change.moved) {
      from.sidecars.move(old, to);
      from.sizes.move(old, to);
    }
    for (const path of change.removed) left.delete(path);
    // One still waiting for its copy is in no manifest to be moved in: it is
    // read where it now is.
    for (const move of change.moved) if (left.delete(move.from)) paths.add(move.to);

    const moved = applyAssetChange(state.manifest, change);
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
    await hold({ ...moved, assets: placed(moved.assets, read) }, left);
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
  let coming: Promise<AssetState> | null = null;
  const rescan = (): Promise<AssetState> =>
    (coming ??= turn(() => {
      coming = null;
      return look();
    }));

  return {
    snapshot: () =>
      turn(async () => {
        const { number, manifest } = state ?? (await look());
        return { number, manifest, documents: await readLibraryTexts(registries, projectPath, manifest.assets) };
      }),
    rescan,
    async settled() {
      const found = await rescan();
      await untilMade();
      return state ?? found;
    },
    async change(work) {
      const paths = await turn(async () => {
        const change = await written(work);
        await take(change);
        return change.read;
      });
      await untilMade(paths);
      return assertDefined(state, 'the assets just changed').number;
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

/** Whose each id is: the file it is held at, when it is still there, else the first walked. */
function ownersOf(read: readonly Read[], held: ReadonlyMap<AssetId, AssetEntry>): ReadonlyMap<AssetId, string> {
  const owners = new Map<AssetId, string>();
  for (const { entry } of read) {
    if (!owners.has(entry.id) || held.get(entry.id)?.path === entry.path) owners.set(entry.id, entry.path);
  }
  return owners;
}

/** A sidecar whose id is another file's: refused as one that does not decode is, naming that file. */
function sameId(path: string, owner: string): RefusedFile {
  const message = `the id of ${owner} already: delete this sidecar for a copy to be an asset of its own`;
  return { path: `${path}${ASSET_META_SUFFIX}`, diagnostics: [{ code: 'field.invalid', message, path: ['id'] }] };
}

function byRefusedPath(a: { readonly path: string }, b: { readonly path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}
