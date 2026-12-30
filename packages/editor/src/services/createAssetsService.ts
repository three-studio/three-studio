import {
  applyAssetDelta,
  assetUrl,
  emptyManifest,
  idMapOf,
  isAssetId,
  isRecord,
  readAssetEntry,
  readAssetManifest,
  readDocument,
  sameData,
  writeDocument,
  type AssetDeltaJson,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetManifest,
  type CoreRegistries,
  type LibraryTexts,
  type RefusedFile,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';
import {
  libraryIn,
  NO_RELOADS,
  remapFolder,
  type AssetReloads,
  type AssetsService,
  type AssetsState,
  type HeldLibrary,
} from './assets';

/**
 * The libraries as a snapshot or a delta leaves them: each of `texts` read into
 * its kind's by that kind's format, under its id, and `gone` out of them.
 *
 * Read here, with the window's registries, so that a document this build
 * refuses is one the window can name with why. A kind nothing changes keeps its
 * object — a material saved leaves the prefabs' identity, and the expansion,
 * alone —, and so does a document written as it was; the table is `previous`
 * itself when no kind changed.
 */
function librariesAfter(
  registries: CoreRegistries,
  previous: ReadonlyMap<AssetKind, HeldLibrary>,
  texts: LibraryTexts,
  gone: ReadonlySet<AssetId>,
  pathOf: (id: AssetId) => string,
): ReadonlyMap<AssetKind, HeldLibrary> {
  const changed = new Map<AssetKind, HeldLibrary>();
  for (const kind of registries.assetKinds.values()) {
    const format = kind.library;
    if (format === undefined || (gone.size === 0 && texts[kind.id] === undefined)) continue;
    const held = previous.get(kind.id);
    const documents = new Map(held?.documents);
    const refused = new Map(held?.refused);
    let moved = false;
    for (const id of gone) {
      const listed = documents.delete(id);
      moved = refused.delete(id) || listed || moved;
    }
    for (const [id, text] of idMapOf(texts[kind.id] ?? {}, isAssetId)) {
      const decoded = readDocument(registries, kind, text, id);
      if (!decoded.ok) {
        documents.delete(id);
        refused.set(id, { path: pathOf(id), diagnostics: decoded.diagnostics });
      } else if (documents.has(id) && sameData(documents.get(id), decoded.value)) {
        continue;
      } else {
        documents.set(id, decoded.value);
        refused.delete(id);
      }
      moved = true;
    }
    if (!moved) continue;
    // By path, in an order that does not depend on which file the main process
    // read first.
    const byPath = [...refused].sort(([, a], [, b]) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    changed.set(kind.id, { format, documents, refused: new Map(byPath) });
  }
  return changed.size === 0 ? previous : new Map([...previous, ...changed]);
}

/** `reloads` with these counted once more; itself when there are none. */
function countedAgain(reloads: AssetReloads, assetIds: readonly AssetId[]): AssetReloads {
  if (assetIds.length === 0) return reloads;
  const count = reloads.count + 1;
  return { count, at: new Map([...reloads.at, ...assetIds.map((id) => [id, count] as const)]) };
}

/** The folder browsed, or the nearest one above it left in the project: another window may have renamed or removed it. */
function folderLeft(folders: readonly string[], browsed: string): string {
  let folder = browsed;
  while (folder !== '' && !folders.includes(folder)) folder = folder.slice(0, Math.max(0, folder.lastIndexOf('/')));
  return folder;
}

/**
 * The window's assets service, given the registries every library document
 * is decoded through and the host that reads and writes the files.
 */
export function createAssetsService(registries: CoreRegistries, host: StudioBridge): AssetsService {
  const store = createStore<AssetsState>()(() => ({
    manifest: emptyManifest(),
    libraries: new Map(),
    reloads: NO_RELOADS,
    revision: 0,
    loading: false,
    error: null,
    query: '',
    revealed: null,
    kindFilter: 'all',
    folder: '',
    sortKey: 'name',
    sortAscending: true,
    viewMode: 'grid',
    tileSize: 88,
  }));
  const { getState: get, setState: set } = store;

  /*
   * The manifest's entries by id, built at the first lookup after the manifest
   * changes. `byId` was a scan of the list, and the Hierarchy asks it for every
   * asset each row on screen names, at each render of the rows: 3 000 entries
   * scanned per reference, where a map answers at once.
   */
  let index: { readonly manifest: AssetManifest; readonly entries: ReadonlyMap<AssetId, AssetEntry> } | null = null;
  const indexed = (): ReadonlyMap<AssetId, AssetEntry> => {
    const { manifest } = get();
    if (index?.manifest !== manifest) {
      index = { manifest, entries: new Map(manifest.assets.map((asset) => [asset.id, asset])) };
    }
    return index.entries;
  };
  /** Those of `entries` this window does not hold yet and something may load; a library's documents come by their texts. */
  const arrivalsIn = (entries: readonly AssetEntry[]): AssetId[] => {
    const held = indexed();
    return entries
      .filter(({ id, kind }) => !held.has(id) && registries.assetKinds.get(kind)?.library === undefined)
      .map(({ id }) => id);
  };

  /** `guard`, for an action whose result the caller needs. `null` means it failed. */
  const guardValue = async <T>(action: () => Promise<T>): Promise<T | null> => {
    set({ loading: true, error: null });
    try {
      return await action();
    } catch (cause) {
      set({ error: cause instanceof Error ? cause.message : String(cause) });
      return null;
    } finally {
      set({ loading: false });
    }
  };
  const guard = async (action: () => Promise<void>): Promise<void> => {
    await guardValue(action);
  };

  /*
   * Where this window stands in what the project tells. Every change to the
   * assets comes as a delta, whichever window made it, or none — a look at the
   * disk, a copy just made —, and is applied here once and in order. Electron
   * orders no event against a reply, so both ends of a call go by numbers: a
   * delta may be heard before the snapshot it follows, and before or after the
   * reply to the call that made it.
   */
  let current = 0;
  let listing: Promise<void> | null = null;
  /** The deltas heard before the snapshot; `null` once it is in. */
  let early: AssetDeltaJson[] | null = [];
  let waiting: readonly { readonly number: number; readonly arrived: () => void }[] = [];

  const arriveAt = (number: number): void => {
    current = number;
    const arrived = waiting.filter((one) => one.number <= number);
    waiting = waiting.filter((one) => one.number > number);
    for (const one of arrived) one.arrived();
  };
  const reached = (number: number): Promise<void> =>
    number <= current ? Promise.resolve() : new Promise((arrived) => (waiting = [...waiting, { number, arrived }]));

  const follow = (delta: AssetDeltaJson): void => {
    if (delta.number <= current) return;
    const before = get();
    const held = indexed();
    const entries: AssetEntry[] = [];
    const removed = new Set(delta.removed);
    const unread: RefusedFile[] = [];
    for (const json of delta.entries) {
      // Its settings crossed as JSON, read here by their kind: the preload
      // could not, a module's kind included. The project decoded them already,
      // so a refusal is a defect: named with the files that do not read.
      const read = readAssetEntry(registries, json);
      if (read.ok) entries.push(read.value);
      else {
        removed.add(json.id);
        unread.push({ path: json.path, diagnostics: read.diagnostics });
      }
    }
    const manifest = applyAssetDelta(before.manifest, {
      entries,
      removed: [...removed],
      folders: delta.folders,
      refused: unread.length === 0 ? delta.refused : [...(delta.refused ?? before.manifest.refused), ...unread],
    });
    const pathOf = (id: AssetId): string => manifest.assets.find((asset) => asset.id === id)?.path ?? id;
    const listed =
      delta.folders !== null ||
      removed.size > 0 ||
      delta.reloaded.length > 0 ||
      entries.some((entry) => held.get(entry.id)?.path !== entry.path);
    set({
      manifest,
      libraries: librariesAfter(registries, before.libraries, delta.documents, removed, pathOf),
      reloads: countedAgain(before.reloads, [...delta.reloaded, ...arrivalsIn(entries)]),
      revision: listed ? before.revision + 1 : before.revision,
      folder: delta.folders === null ? before.folder : folderLeft(delta.folders, before.folder),
    });
    arriveAt(delta.number);
  };
  host.assets.onAssetsChanged((delta) => {
    if (early === null) follow(delta);
    else early.push(delta);
  });

  const service: AssetsService = {
    store,

    resolver: {
      url: (assetId) => {
        const entry = service.byId(assetId);
        // The scaled copy when the import made one. This is the single place
        // the editor decides that, which is what the resolver interface is for:
        // nothing downstream — not the cache, not a system, not a material slot
        // — learns that a source file and the file being loaded are ever
        // different.
        return entry ? assetUrl(entry.importedPath ?? entry.path, entry.hash) : null;
      },
      // Off the sidecar, which the manifest is a cache of: what the author
      // chose in the import dialog, and what the file's own bytes said then,
      // how an image stores light. This is what makes an Unreal FBX the size it
      // was imported at rather than the size it was exported at.
      settings: (assetId) => service.byId(assetId)?.settings ?? null,
    },

    get listing() {
      return listing;
    },

    refresh: () => {
      listing = guard(async () => {
        const snapshot = await host.assets.list();
        // What this window holds is already past it.
        if (snapshot.number < current) return;
        // Each asset's settings crossed as JSON, read here by their kind with
        // the window's registries: the preload could not, a module's kind
        // included.
        const manifest = readAssetManifest(registries, snapshot.manifest);
        const paths = new Map(manifest.assets.map((asset) => [asset.id, asset.path]));
        set({
          manifest,
          libraries: librariesAfter(registries, new Map(), snapshot.documents, new Set(), (id) => paths.get(id) ?? id),
          reloads: countedAgain(get().reloads, arrivalsIn(manifest.assets)),
          revision: get().revision + 1,
        });
        arriveAt(snapshot.number);
        const heard = early ?? [];
        early = null;
        for (const delta of heard) follow(delta);
      }).finally(() => (listing = null));
      return listing;
    },
    reached,

    library: (kind) => libraryIn(get(), kind),

    createDocument: async (kind, name, document, assetId, folder = '') => {
      await reached(await host.assets.createDocument(kind.id, name, writeDocument(registries, kind, document), assetId, folder));
      return assetId;
    },

    saveDocument: async (kind, assetId, document) => {
      const entry = service.byId(assetId);
      if (entry) await reached(await host.assets.saveDocument(kind.id, entry.path, writeDocument(registries, kind, document)));
    },

    setSettings: async (assetId, settings) => {
      const entry = service.byId(assetId);
      if (entry) await reached(await host.assets.setSettings(entry.path, settings));
    },

    remove: (assetPath) => guard(async () => reached(await host.assets.remove(assetPath))),
    move: (assetPath, targetFolder) => guard(async () => reached(await host.assets.move(assetPath, targetFolder))),

    createFolder: (path) =>
      guardValue(async () => {
        const { number, folder } = await host.assets.createFolder(path);
        await reached(number);
        return folder;
      }),

    renameFolder: (folder, name) =>
      guardValue(async () => {
        const browsed = get().folder;
        const renamed = await host.assets.renameFolder(folder, name);
        await reached(renamed.number);
        // The delta left the browser on the nearest folder that stood, as it
        // does every window's; this one knows where the folder went.
        const followed = remapFolder(browsed, folder, renamed.folder);
        if (followed !== browsed) set({ folder: followed });
        return renamed.folder;
      }),

    removeFolder: (folder) => guard(async () => reached(await host.assets.removeFolder(folder))),

    reveal: (assetId) => {
      const entry = service.byId(assetId);
      if (!entry) return;
      // Folder and filters cleared, not just the folder: an asset hidden behind
      // a kind filter or a stale search would be "revealed" onto an empty grid.
      set({ folder: entry.folder, query: '', kindFilter: 'all', revealed: assetId });
    },
    clearRevealed: () => set({ revealed: null }),
    setQuery: (query) => set({ query }),
    setKindFilter: (kindFilter) => set({ kindFilter }),
    setFolder: (folder) => set({ folder }),
    setSort: (key) =>
      set((state) =>
        state.sortKey === key ? { sortAscending: !state.sortAscending } : { sortKey: key, sortAscending: true },
      ),
    setViewMode: (viewMode) => set({ viewMode }),
    setTileSize: (tileSize) => set({ tileSize }),

    byId: (assetId) => indexed().get(assetId),
    byKind: (kind) => get().manifest.assets.filter((asset) => asset.kind === kind),

    values(kind, assetId) {
      const held = get().libraries.get(kind);
      const document = held?.format.values === undefined ? undefined : held.documents.get(assetId);
      return isRecord(document) ? document : null;
    },
  };
  return service;
}
