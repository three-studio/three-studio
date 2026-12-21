import {
  applyAssetChange,
  assetUrl,
  emptyManifest,
  idMapOf,
  isAssetId,
  isRecord,
  formatDiagnostics,
  readAssetEntry,
  readAssetManifest,
  type AssetChange,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetManifest,
  type CoreRegistries,
  type RefusedFile,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';
import { sameData } from '../state/sameData';
import { libraryIn, NO_RELOADS, remapFolder, type AssetsService, type AssetsState, type HeldLibrary } from './assets';

/**
 * Every library kind's documents read from their files' texts, by kind: each
 * file decoded by its kind's format under its key, here, with the window's
 * registries, so that a document this build refuses is one the window can
 * name with why. A kind whose documents and refusals are those `previous`
 * holds keeps that object — a refresh that changed no prefab leaves the
 * prefabs' identity, and the expansion, alone —, and the table is `previous`
 * itself when no kind changed.
 */
function readLibraries(
  registries: CoreRegistries,
  texts: Readonly<Record<string, Readonly<Record<string, string>>>>,
  manifest: AssetManifest,
  previous: ReadonlyMap<AssetKind, HeldLibrary>,
): ReadonlyMap<AssetKind, HeldLibrary> {
  const paths = new Map(manifest.assets.map((asset) => [asset.id, asset.path]));
  const next = new Map<AssetKind, HeldLibrary>();
  for (const kind of registries.assetKinds.values()) {
    const format = kind.library;
    if (format === undefined) continue;
    const documents = new Map<AssetId, unknown>();
    const refused: [AssetId, RefusedFile][] = [];
    for (const [id, text] of idMapOf(texts[kind.id] ?? {}, isAssetId)) {
      const decoded = format.read(registries, text, id);
      if (decoded.ok) documents.set(id, decoded.value);
      else refused.push([id, { path: paths.get(id) ?? id, diagnostics: decoded.diagnostics }]);
    }
    // By path, in an order that does not depend on which read the main
    // process finished first.
    refused.sort(([, a], [, b]) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const held = previous.get(kind.id);
    const read = { format, documents, refused: new Map(refused) };
    next.set(
      kind.id,
      held?.format === format && sameData(held.documents, read.documents) && sameData(held.refused, read.refused)
        ? held
        : read,
    );
  }
  const unchanged = next.size === previous.size && [...next].every(([kind, held]) => previous.get(kind) === held);
  return unchanged ? previous : next;
}

/** `libraries` without the documents of `gone`, each kind's object kept where it held none of them. */
function withoutAssets(
  libraries: ReadonlyMap<AssetKind, HeldLibrary>,
  gone: ReadonlySet<AssetId>,
): ReadonlyMap<AssetKind, HeldLibrary> {
  const kept = <T,>(table: ReadonlyMap<AssetId, T>) => new Map([...table].filter(([id]) => !gone.has(id)));
  const touches = (held: HeldLibrary) => [...gone].some((id) => held.documents.has(id) || held.refused.has(id));
  return new Map(
    [...libraries].map(([kind, held]) => [
      kind,
      touches(held) ? { format: held.format, documents: kept(held.documents), refused: kept(held.refused) } : held,
    ]),
  );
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

  /**
   * Moves the manifest on by one mutation, instead of asking for a new one.
   *
   * Every mutation used to be followed by `assets.list()`, which is a full walk
   * of `assets/` in the main process and a manifest of every asset in the
   * project coming back across the bridge. Measured on three thousand assets:
   * **196 ms**, for a rename that touched one file. A change is a handful of
   * paths, and applying it is a substitution.
   *
   * Nothing here decides what happened — the main process says so, because it
   * is the only side that can. See `AssetChange`.
   *
   * The change is handed back so a caller can read the path an operation
   * settled on out of the same value the manifest was updated from, rather than
   * out of a second return that could disagree with it.
   */
  const adopt = (change: AssetChange): AssetChange => {
    const { manifest, revision } = get();
    set({ manifest: applyAssetChange(manifest, change), revision: revision + 1 });
    return change;
  };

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
        return entry ? assetUrl(entry.importedPath ?? entry.path) : null;
      },
      // Off the sidecar, where the import worked it out from the file's own
      // bytes. The manifest is a cache of those sidecars, so this costs a map
      // lookup where deriving it again would cost a read of every image in the
      // project.
      encoding: (assetId) => {
        const settings = service.byId(assetId)?.settings;
        return settings?.kind === 'texture' ? settings.encoding : null;
      },
      // What the author chose in the import dialog, from the same cache. This
      // is what makes an Unreal FBX the size it was imported at rather than the
      // size it was exported at.
      settings: (assetId) => service.byId(assetId)?.settings ?? null,
    },

    refresh: () =>
      guard(async () => {
        const [manifestJson, texts] = await Promise.all([host.assets.list(), host.assets.readLibraries()]);
        // Each asset's settings crossed as JSON, read here by their kind with
        // the window's registries: the preload could not, a module's kind
        // included.
        const manifest = readAssetManifest(registries, manifestJson);
        set({
          manifest,
          libraries: readLibraries(registries, texts, manifest, get().libraries),
          revision: get().revision + 1,
        });
      }),

    library: (kind) => libraryIn(get(), kind),

    createDocument: async (kind, name, document, assetId) => {
      const format = kind.library;
      if (format === undefined) throw new Error(`A ${kind.label.toLowerCase()} has no document to write.`);
      const created = await host.assets.createDocument(kind.id, name, format.write(registries, document), assetId);
      await service.refresh();
      return created;
    },

    saveDocument: async (kind, assetId, document) => {
      const entry = service.byId(assetId);
      const format = kind.library;
      if (!entry || format === undefined) return;
      await host.assets.saveDocument(kind.id, entry.path, format.write(registries, document));
      const { libraries } = get();
      const held = libraries.get(kind.id);
      if (held === undefined) return;
      const refused = new Map(held.refused);
      refused.delete(assetId);
      set({
        libraries: new Map(libraries).set(kind.id, {
          format: held.format,
          documents: new Map(held.documents).set(assetId, document),
          refused,
        }),
      });
    },

    setSettings: async (assetId, settings) => {
      const entry = service.byId(assetId);
      if (!entry) return;
      // Read back by its kind with the window's registries, as the manifest is:
      // the entry crossed as JSON.
      const read = readAssetEntry(registries, await host.assets.setSettings(entry.path, settings));
      if (!read.ok) throw new Error(formatDiagnostics(`The settings applied to ${entry.path} came back unreadable:`, read.diagnostics));
      const { manifest, reloads, revision } = get();
      const count = reloads.count + 1;
      set({
        manifest: { ...manifest, assets: manifest.assets.map((asset) => (asset.id === assetId ? read.value : asset)) },
        revision: revision + 1,
        reloads: { count, at: new Map(reloads.at).set(assetId, count) },
      });
    },

    remove: (assetPath) =>
      guard(async () => {
        const change = await host.assets.remove(assetPath);
        const removed = new Set(change.removed);
        const gone = new Set(get().manifest.assets.filter((a) => removed.has(a.path)).map((a) => a.id));
        adopt(change);
        if (gone.size === 0) return;
        // Out of the libraries too, which nothing reads again until a refresh:
        // Play went on bouncing a ball by a physics material the hierarchy
        // called gone, and a deleted material or prefab went on being drawn,
        // where the delete dialog says what linked it shows nothing.
        set({ libraries: withoutAssets(get().libraries, gone) });
      }),

    move: (assetPath, targetFolder) =>
      guard(async () => {
        adopt(await host.assets.move(assetPath, targetFolder));
      }),

    createFolder: (path) =>
      guardValue(async () => {
        const change = adopt(await host.assets.createFolder(path));
        // The path it settled on, which is not always the one asked for: the
        // leaf is suffixed on collision, and navigating into what was requested
        // would land nowhere. The deepest added folder is the one that was
        // created.
        return change.addedFolders.at(-1) ?? null;
      }),

    renameFolder: (folder, name) =>
      guardValue(async () => {
        const change = adopt(await host.assets.renameFolder(folder, name));
        const renamed = change.addedFolders[0] ?? null;
        if (renamed !== null) set({ folder: remapFolder(get().folder, folder, renamed) });
        return renamed;
      }),

    removeFolder: (folder) =>
      guard(async () => {
        const change = adopt(await host.assets.removeFolder(folder));
        if (change.removedFolders.length > 0) set({ folder: remapFolder(get().folder, folder, null) });
      }),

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
