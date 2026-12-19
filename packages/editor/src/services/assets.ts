import type {
  AssetEntry,
  AssetId,
  AssetKind,
  AssetManifest,
  MaterialDef,
  PhysicsMaterialDef,
  PrefabDoc,
  RefusedFile,
} from '@three-studio/core';
import type { AssetResolver } from '@three-studio/runtime';
import type { ReadonlyStore } from './store';

/*
 * The assets service's shape, apart from the factory that makes it
 * (`createAssetsService.ts`), which reaches the document: see `play.ts` for
 * why the two are kept in two files.
 */

export type AssetSortKey = 'name' | 'importedAt' | 'sizeBytes' | 'kind';
export type AssetViewMode = 'grid' | 'list';

export interface AssetsState {
  readonly manifest: AssetManifest;
  /**
   * Bumped whenever the manifest is replaced.
   *
   * The inspector computes a dropdown's options when it builds the pane, so
   * importing a texture while an object was selected left the slot listing the
   * assets that existed a moment earlier — the texture was on disk, in the
   * store and in the Project panel, and simply absent from the only control
   * that could apply it. Panels fold this into what they treat as their shape.
   */
  readonly revision: number;
  /**
   * Contents of every preset material asset, by id.
   *
   * Held here rather than fetched on demand because the binder builds a mesh
   * synchronously; see `SceneBinder.setMaterialLibrary`.
   */
  readonly materials: ReadonlyMap<AssetId, MaterialDef>;
  /**
   * Every physics material, by asset id. Nothing in the edit view reads one:
   * Play, a launch and the Inspector read the table itself.
   */
  readonly physicsMaterials: ReadonlyMap<AssetId, PhysicsMaterialDef>;
  /**
   * Every prefab, by asset id. The document holds the same table, pushed each
   * time it moves: its instances expand from it.
   */
  readonly prefabs: ReadonlyMap<AssetId, PrefabDoc>;
  /**
   * The prefab files this build refused, each with why: left out of `prefabs`,
   * so their instances draw empty and are marked as a missing prefab's are,
   * and kept here to be named when the project opens.
   */
  readonly refusedPrefabs: ReadonlyMap<AssetId, RefusedFile>;
  readonly loading: boolean;
  readonly error: string | null;

  // Browsing state, kept here so it survives the panel being re-docked.
  readonly query: string;
  readonly kindFilter: AssetKind | 'all';
  readonly folder: string;
  readonly sortKey: AssetSortKey;
  readonly sortAscending: boolean;
  readonly viewMode: AssetViewMode;
  readonly tileSize: number;
  /** Set by `reveal`, cleared by the panel once it has drawn the highlight. */
  readonly revealed: AssetId | null;
}

/**
 * The project's assets as this window knows them: the manifest, the libraries
 * read from their files, the Project panel's browsing, and every write to an
 * asset file.
 */
export interface AssetsService {
  readonly store: ReadonlyStore<AssetsState>;
  /**
   * Maps asset ids onto the custom protocol the main process serves, reading
   * the manifest as it is when asked, so it stays right as assets are imported.
   *
   * The editor's half of the runtime's `AssetResolver`; an exported web build
   * supplies a different one that points at files inside the bundle, and the
   * runtime never has to know which it got.
   */
  readonly resolver: AssetResolver;

  /** Reads the manifest and the libraries again. */
  refresh(): Promise<void>;
  /** Extracts an embedded material into a new asset; returns its id. */
  createMaterial(name: string, material: MaterialDef): Promise<AssetId>;
  /** Writes a new prefab, under `assetId` when given — a redo writes it back under the id it had. */
  createPrefab(name: string, prefab: PrefabDoc, assetId?: AssetId): Promise<AssetId>;
  /** Writes back to a material asset, then re-reads so every user updates. */
  saveMaterial(assetId: AssetId, material: MaterialDef): Promise<void>;
  /** Writes a new physics material asset; returns its id. */
  createPhysicsMaterial(name: string, material: PhysicsMaterialDef): Promise<AssetId>;
  /** Writes back to a physics material asset, every collider linking it following. */
  savePhysicsMaterial(assetId: AssetId, material: PhysicsMaterialDef): Promise<void>;
  /** Writes a prefab back, its file recording the versions of the types the window's registries define. */
  savePrefab(assetId: AssetId, prefab: PrefabDoc): Promise<void>;
  remove(assetPath: string): Promise<void>;
  move(assetPath: string, targetFolder: string): Promise<void>;
  /**
   * Creates a folder at a full path under `assets/`, returning the one it got.
   *
   * A full path rather than a name in the current folder: the import dialog
   * browses somewhere of its own, and it would otherwise create folders in
   * whatever the Project panel happened to be showing behind it.
   */
  createFolder(path: string): Promise<string | null>;
  /** Renames a folder and follows the current one through it. */
  renameFolder(folder: string, name: string): Promise<string | null>;
  /** Removes an empty folder; falls back to its parent if it was the one open. */
  removeFolder(folder: string): Promise<void>;

  /** Brings an asset into view in the browser and flags it for a moment. */
  reveal(assetId: AssetId): void;
  clearRevealed(): void;
  setQuery(query: string): void;
  setKindFilter(kind: AssetKind | 'all'): void;
  setFolder(folder: string): void;
  /** Sorts by `key`; the active column again flips the direction, like every file browser. */
  setSort(key: AssetSortKey): void;
  setViewMode(mode: AssetViewMode): void;
  setTileSize(size: number): void;

  /** The entry an id names. */
  byId(assetId: AssetId): AssetEntry | undefined;
  byKind(kind: AssetKind): AssetEntry[];

  /*
   * The values of the assets an object of a component can be filled by — a
   * mesh's material, a collider's physics material — through one way in for
   * every kind: the Inspector shows, edits and tunes them by the kind a
   * schema's link names, and names no library. The libraries are named here
   * alone, until asset kinds register their own.
   */

  /** The values of the asset `assetId` names, from its kind's library; `null` for a kind with none, or an id the project lacks. */
  values(kind: AssetKind, assetId: AssetId): object | null;
  /** Writes an asset's values to its file, made whole by its kind first; nothing for a kind with no values. */
  saveValues(kind: AssetKind, assetId: AssetId, values: object): Promise<void>;
}

/**
 * Unity's typed search: a bare word matches the name, `t:` narrows by type and
 * `f:` by folder, so a query like `t:texture rock` reads the way it does there.
 */
export function filterAndSortAssets(state: {
  manifest: AssetManifest;
  query: string;
  kindFilter: AssetKind | 'all';
  folder: string;
  sortKey: AssetSortKey;
  sortAscending: boolean;
}): AssetEntry[] {
  const terms = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const nameTerms: string[] = [];
  let typeTerm: string | null = null;
  let folderTerm: string | null = null;

  for (const term of terms) {
    if (term.startsWith('t:')) typeTerm = term.slice(2);
    else if (term.startsWith('f:')) folderTerm = term.slice(2);
    else nameTerms.push(term);
  }

  // A search looks across the whole project; without one, browsing is scoped
  // to the selected folder.
  const searching = terms.length > 0;

  const filtered = state.manifest.assets.filter((asset) => {
    if (state.kindFilter !== 'all' && asset.kind !== state.kindFilter) return false;
    // The kind lowered as the query is: `t:physicsmaterial` is how it is typed.
    if (typeTerm !== null && !asset.kind.toLowerCase().startsWith(typeTerm)) return false;
    if (folderTerm !== null && !asset.folder.toLowerCase().includes(folderTerm)) return false;

    if (!searching && asset.folder !== state.folder) return false;

    const haystack = asset.name.toLowerCase();
    return nameTerms.every((term) => haystack.includes(term));
  });

  const direction = state.sortAscending ? 1 : -1;
  return filtered.sort((a, b) => {
    switch (state.sortKey) {
      case 'name':
        return a.name.localeCompare(b.name) * direction;
      case 'kind':
        return (a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)) * direction;
      case 'sizeBytes':
        return (a.sizeBytes - b.sizeBytes) * direction;
      case 'importedAt':
        return (a.importedAt - b.importedAt) * direction;
    }
  });
}

/**
 * Follows a folder through a rename or a removal of one of its ancestors.
 *
 * `to === null` means it was removed, and the answer is its parent. The prefix
 * test is on `${from}/` rather than `from` because a bare `startsWith` also
 * matches `models-old` when `models` is renamed, and quietly moves the browser
 * into a folder that was never touched.
 */
export function remapFolder(current: string, from: string, to: string | null): string {
  if (from === '') return current;
  if (current !== from && !current.startsWith(`${from}/`)) return current;
  if (to === null) return from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  return `${to}${current.slice(from.length)}`;
}

/** Immediate child folders of `parent`, for the folder tree. */
export function childFolders(manifest: AssetManifest, parent: string): string[] {
  const prefix = parent === '' ? '' : `${parent}/`;
  const children = new Set<string>();

  for (const folder of manifest.folders) {
    if (!folder.startsWith(prefix) || folder === parent) continue;
    const rest = folder.slice(prefix.length);
    if (rest === '' || rest.includes('/')) continue;
    children.add(folder);
  }
  return [...children].sort();
}

/**
 * The libraries whose content a pane shows without the document moving: a
 * linked asset's values, a prefab's contents. Read with `useShallow`, so that
 * a change to one of them, and only that, is a change.
 */
export const selectLibraries = (state: AssetsState) => [state.materials, state.physicsMaterials, state.prefabs] as const;
