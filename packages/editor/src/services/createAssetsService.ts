import {
  applyAssetChange,
  assetUrl,
  conformMaterial,
  conformPhysicsMaterial,
  decodePrefab,
  emptyManifest,
  idMapOf,
  isAssetId,
  jsonOf,
  prefabJsonOf,
  readAssetManifest,
  type AssetChange,
  type AssetEntry,
  type AssetId,
  type AssetManifest,
  type CoreRegistries,
  type PrefabDoc,
  type RefusedFile,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';
import { remapFolder, type AssetsService, type AssetsState } from './assets';

/**
 * The window's assets service, given the registries every prefab's components
 * are decoded through and the host that reads and writes the files.
 *
 * Each time the prefab table moves, it is pushed into the document, whose
 * instances expand from it: the document is a module store until it has a
 * service of its own, and asking this one back would make it reach the
 * window's services.
 */
export function createAssetsService(registries: CoreRegistries, host: StudioBridge): AssetsService {
  const store = createStore<AssetsState>()(() => ({
    manifest: emptyManifest(),
    materials: new Map(),
    physicsMaterials: new Map(),
    prefabs: new Map(),
    refusedPrefabs: new Map(),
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
   * The prefabs, a new table whenever one moves: the documents' expansion and
   * the edit view read it by identity, with nothing pushed to them.
   */
  const setPrefabs = (prefabs: ReadonlyMap<AssetId, PrefabDoc>, partial: Partial<AssetsState> = {}): void => {
    set({ ...partial, prefabs });
  };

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
        const [manifestJson, materialRecord, physicsMaterialRecord, prefabTexts] = await Promise.all([
          host.assets.list(),
          host.assets.readMaterials(),
          host.assets.readPhysicsMaterials(),
          host.assets.readPrefabs(),
        ]);
        // Each asset's settings crossed as JSON, read here by their kind with
        // the window's registries: the preload could not, a module's kind
        // included.
        const manifest = readAssetManifest(registries, manifestJson);
        // Records over the bridge, Maps here: a key read back as an id is
        // checked as one, and each file is decoded under it, here, so that a
        // prefab this build refuses is one the window can name with why.
        const prefabs = new Map<AssetId, PrefabDoc>();
        const refused: [AssetId, RefusedFile][] = [];
        for (const [id, text] of idMapOf(prefabTexts, isAssetId)) {
          const decoded = decodePrefab(registries, text, id);
          if (decoded.ok) prefabs.set(id, decoded.value);
          else refused.push([id, { path: manifest.assets.find((asset) => asset.id === id)?.path ?? id, diagnostics: decoded.diagnostics }]);
        }
        // By path, in an order that does not depend on which read the main
        // process finished first.
        refused.sort(([, a], [, b]) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        setPrefabs(prefabs, {
          manifest,
          materials: idMapOf(materialRecord, isAssetId),
          physicsMaterials: idMapOf(physicsMaterialRecord, isAssetId),
          refusedPrefabs: new Map(refused),
          revision: get().revision + 1,
        });
      }),

    createPrefab: async (name, prefab, assetId) => {
      const created = await host.assets.createPrefab(name, jsonOf(prefabJsonOf(registries, prefab)), assetId ?? prefab.id);
      await service.refresh();
      return created;
    },

    createMaterial: async (name, material) => {
      const assetId = await host.assets.createMaterial(name, material);
      await service.refresh();
      return assetId;
    },

    saveMaterial: async (assetId, material) => {
      const entry = service.byId(assetId);
      if (!entry) return;
      await host.assets.saveMaterial(entry.path, material);
      // Update in place as well as re-reading: the round trip is a few
      // milliseconds, and a slider that snaps back in between reads as a bug.
      set({ materials: new Map(get().materials).set(assetId, material) });
    },

    createPhysicsMaterial: async (name, material) => {
      const assetId = await host.assets.createPhysicsMaterial(name, material);
      await service.refresh();
      return assetId;
    },

    savePhysicsMaterial: async (assetId, material) => {
      const entry = service.byId(assetId);
      if (!entry) return;
      await host.assets.savePhysicsMaterial(entry.path, material);
      // In place as well, as `saveMaterial` does, so a slider does not snap back.
      set({ physicsMaterials: new Map(get().physicsMaterials).set(assetId, material) });
    },

    savePrefab: async (assetId, prefab) => {
      const entry = service.byId(assetId);
      if (!entry) return;
      await host.assets.savePrefab(entry.path, jsonOf(prefabJsonOf(registries, prefab)), assetId);
      // Updated in place as well as written: every instance re-expands from
      // this table, and waiting for a re-read would show the old shape in
      // between.
      setPrefabs(new Map(get().prefabs).set(assetId, prefab), { revision: get().revision + 1 });
    },

    remove: (assetPath) =>
      guard(async () => {
        const change = await host.assets.remove(assetPath);
        const removed = new Set(change.removed);
        const gone = new Set(get().manifest.assets.filter((a) => removed.has(a.path)).map((a) => a.id));
        adopt(change);
        if (gone.size === 0) return;
        // Out of the tables too, which nothing reads again until a refresh:
        // Play went on bouncing a ball by a physics material the hierarchy
        // called gone, and a deleted material or prefab went on being drawn,
        // where the delete dialog says what linked it shows nothing.
        const kept = <T,>(table: ReadonlyMap<AssetId, T>) => new Map([...table].filter(([id]) => !gone.has(id)));
        const { materials, physicsMaterials, prefabs } = get();
        setPrefabs(kept(prefabs), { materials: kept(materials), physicsMaterials: kept(physicsMaterials) });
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
      const { materials, physicsMaterials } = get();
      switch (kind) {
        case 'material':
          return materials.get(assetId) ?? null;
        case 'physicsMaterial':
          return physicsMaterials.get(assetId) ?? null;
        default:
          return null;
      }
    },
    async saveValues(kind, assetId, values) {
      switch (kind) {
        case 'material':
          return service.saveMaterial(assetId, conformMaterial(values));
        case 'physicsMaterial':
          return service.savePhysicsMaterial(assetId, conformPhysicsMaterial(values));
        default:
          return;
      }
    },
  };
  return service;
}
