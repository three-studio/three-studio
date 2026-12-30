import {
  heldFor,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetManifest,
  type AssetSettings,
  type CoreRegistries,
  type HeldDocuments,
  type LibraryKind,
  type RefusedFile,
} from '@three-studio/core';
import type { AssetResolver } from '@three-studio/runtime';
import type { ReadonlyStore } from './store';

/*
 * The assets service's shape, apart from the factory that makes it
 * (`createAssetsService.ts`), which reaches the document: see `play.ts` for
 * why the two are kept in two files.
 */

/** A library kind's documents as this window holds them, by asset id, and the files it refused, each with why. */
export interface Library<D> {
  readonly documents: ReadonlyMap<AssetId, D>;
  /**
   * Left out of `documents`: what links one plays its own values, a prefab's
   * instances draw empty and are marked as a missing prefab's are. Kept to be
   * named when the project opens.
   */
  readonly refused: ReadonlyMap<AssetId, RefusedFile>;
}

/** A library as the store holds it: with the format that read it, which tells whose documents they are. */
export interface HeldLibrary extends HeldDocuments {
  readonly refused: ReadonlyMap<AssetId, RefusedFile>;
}

const NO_DOCUMENTS: ReadonlyMap<AssetId, never> = new Map<AssetId, never>();
const NO_REFUSALS: ReadonlyMap<AssetId, RefusedFile> = new Map();
const NO_LIBRARY: Library<never> = { documents: NO_DOCUMENTS, refused: NO_REFUSALS };

/** `kind`'s library in `state`: the same object until that kind's library changes; empty for a kind with none. */
export function libraryIn<D>(state: AssetsState, kind: LibraryKind<D>): Library<D> {
  return heldFor(state.libraries, kind) ?? NO_LIBRARY;
}

export type AssetSortKey = 'name' | 'importedAt' | 'sizeBytes' | 'kind';
export type AssetViewMode = 'grid' | 'list';

export interface AssetsState {
  readonly manifest: AssetManifest;
  /**
   * Bumped when what a pane lists has changed: an asset or a folder added,
   * removed or moved, an asset loaded again. Not when a document is written:
   * the Inspector builds its pane again on it, and a material saved in another
   * window would take the focus from the field being typed in.
   *
   * The inspector computes a dropdown's options when it builds the pane, so
   * importing a texture while an object was selected left the slot listing the
   * assets that existed a moment earlier — the texture was on disk, in the
   * store and in the Project panel, and simply absent from the only control
   * that could apply it. Panels fold this into what they treat as their shape.
   */
  readonly revision: number;
  /**
   * Every library kind's documents, by kind: a material's values, a prefab,
   * a module's.
   *
   * Held here rather than fetched on demand because the binder builds a mesh
   * and expands a prefab synchronously. Read through `library` by the kind's
   * handle; each kind's is replaced only when it changes, so the edit view and
   * the documents' expansion, which compare a library by identity, see a
   * material's change and not a prefab's.
   */
  readonly libraries: ReadonlyMap<AssetKind, HeldLibrary>;
  /** Each asset that came, or whose file, copy or settings changed, at the count it did: what its followers load again. */
  readonly reloads: AssetReloads;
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
 * The assets to load again, by count — new settings applied in any window, a
 * file changed on disk, one this window did not know —: a follower — the asset
 * cache, the edit view, Play, the audio — keeps the count it last saw and loads
 * again each asset counted past it (`reloadedSince`). A count rather than a list
 * of events: two followers read it each at its own pace, and nothing is drained.
 *
 * One that comes too, since a scene may have been drawn without it: the first
 * list lands after the edit view when the copies of a project's large files are
 * still to be made, and a file pulled in or put back is told later still. A model
 * kept the box drawn in its place, and a light went without its image, until the
 * scene was opened again.
 */
export interface AssetReloads {
  readonly count: number;
  readonly at: ReadonlyMap<AssetId, number>;
}

const NO_COUNTS: ReadonlyMap<AssetId, number> = new Map();
export const NO_RELOADS: AssetReloads = { count: 0, at: NO_COUNTS };

/** The assets to load again past `seen`; empty, and nothing made, while there is none. */
export function reloadedSince(reloads: AssetReloads, seen: number): ReadonlySet<AssetId> {
  if (reloads.count <= seen) return NO_ASSETS;
  const found = new Set<AssetId>();
  for (const [assetId, count] of reloads.at) if (count > seen) found.add(assetId);
  return found;
}

const NO_ASSETS: ReadonlySet<AssetId> = new Set();

/**
 * The project's assets as this window knows them: the manifest, the libraries
 * read from their files, the Project panel's browsing, and every write to an
 * asset file.
 *
 * Read whole once, as the window opens, then moved by the deltas the project
 * tells, whichever window made the change, or none. A method that writes
 * changes nothing here itself: it resolves once this window has applied the
 * delta its call led to, so what it wrote is in the store.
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

  /** Reads the manifest and the libraries whole: as the window opens, and never after. */
  refresh(): Promise<void>;
  /**
   * The read `refresh` has under way, `null` when it has none: what has to know
   * everything the project holds — what a scene cannot find, what Play runs —
   * waits for it. As long as the copies of the project's large files take, the
   * first time it is opened. Never rejects: what stopped it is in `error`.
   */
  readonly listing: Promise<void> | null;
  /** Resolves once this window has applied the delta of this number: what a call that changes assets answers. */
  reached(number: number): Promise<void>;
  /** `kind`'s library: the same object until that kind's library changes. */
  library<D>(kind: LibraryKind<D>): Library<D>;
  /**
   * Writes a new document of `kind` under `assetId` — a prefab's own, a fresh
   * one for anything else, or, for the redo of a creation, the one it had —;
   * returns the id. In `folder`, or, left out, in its kind's own.
   */
  createDocument<D>(kind: LibraryKind<D>, name: string, document: D, assetId: AssetId, folder?: string): Promise<AssetId>;
  /** Writes a document back, its file as its kind's format writes it; nothing, for one gone from the project. */
  saveDocument<D>(kind: LibraryKind<D>, assetId: AssetId, document: D): Promise<void>;
  /**
   * Applies new settings to an asset: the main decodes them by its kind, writes
   * its sidecar and makes its scaled copy — a model's re-compression takes as
   * long as its import's —, then every window loads it again (`reloads`).
   * Rejects, naming the faults, settings its kind refuses.
   */
  setSettings(assetId: AssetId, settings: AssetSettings): Promise<void>;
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
  /** Renames a folder, following the one browsed through it. */
  renameFolder(folder: string, name: string): Promise<string | null>;
  /** Removes an empty folder. */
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

  /**
   * The values of the asset `assetId` names, an object of a component can be
   * filled by — a mesh's material, a collider's physics material —: a document
   * of its kind's library when that library's documents are a schema's values;
   * `null` for any other kind, or an id the project lacks.
   */
  values(kind: AssetKind, assetId: AssetId): object | null;
}

/**
 * Unity's typed search: a bare word matches the name, `t:` narrows by type and
 * `f:` by folder, so a query like `t:texture rock` reads the way it does there.
 * A type is matched by its kind's id or its label, as `kinds` registers them.
 */
export function filterAndSortAssets(state: {
  kinds: CoreRegistries['assetKinds'];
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
    // The kind lowered as the query is: `t:physicsmaterial` is how it is typed,
    // and `t:physics` the label's first word.
    if (typeTerm !== null && !matchesType(state.kinds, asset.kind, typeTerm)) return false;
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

function matchesType(kinds: CoreRegistries['assetKinds'], kind: AssetKind, term: string): boolean {
  const label = kinds.get(kind)?.label.toLowerCase();
  return kind.toLowerCase().startsWith(term) || (label !== undefined && label.startsWith(term));
}

/**
 * Follows a folder through a rename or a removal of one of its ancestors, for
 * the window that made it: another only sees the folder go.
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
 * The libraries, whose content a pane shows without the document moving: a
 * linked asset's values, a prefab's contents. A new table only when one of
 * them changes.
 */
export const selectLibraries = (state: AssetsState): ReadonlyMap<AssetKind, HeldLibrary> => state.libraries;
