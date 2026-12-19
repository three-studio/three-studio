import {
  FIT_TO_METRE,
  importerForFile,
  type AssetImportResult,
  type CoreRegistries,
  type ImportSessionState,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';
import {
  applySettingsToKin,
  buildImportPlan,
  createRows,
  resetRow,
  updateRowSettings,
  type ImportRow,
  type SettingsDraft,
} from '../import/plan';
import type { AssetFacts } from '../import/preview/facts';
import { remapFolder, type AssetsService } from './assets';
import type { NotificationsService } from './notifications';
import type { ReadonlyStore } from './store';

export interface ImportState {
  readonly sessionId: string | null;
  readonly rows: readonly ImportRow[];
  readonly selectedId: string | null;
  /**
   * Where the batch lands. `''` keeps its old meaning — each format under the
   * directory its importer names — which is what the browser calls Automatic.
   */
  readonly folder: string;
  /**
   * Which folder the destination browser is showing.
   *
   * Separate from `folder` only so that the root can be browsed while
   * Automatic is the choice; navigating into a folder sets both.
   */
  readonly browsePath: string;
  /** What the preview read about the selected file; cleared when it changes. */
  readonly facts: AssetFacts | null;
  /** True while the session is opening or the import is running. */
  readonly busy: boolean;
  readonly error: string | null;
}

/**
 * The import dialog's state, and the only thing that opens it.
 *
 * Modelled on `askForText`: one call from anywhere, a promise back. Which is
 * what lets the three ways of importing — the drop on the project panel, the
 * toolbar button, the inspector's empty asset slot — be one flow. The slot in
 * particular needs the id of what was imported, and gets it from the promise.
 */
export interface ImportService {
  readonly store: ReadonlyStore<ImportState>;
  /**
   * Stages files and opens the dialog. Resolves with what was imported, or
   * `null` if the author cancelled.
   *
   * Nothing reaches the project between this call and the author confirming.
   */
  open(sourcePaths: readonly string[]): Promise<AssetImportResult | null>;
  /** The native picker, then the same dialog. */
  browse(): Promise<AssetImportResult | null>;

  select(id: string): void;
  /**
   * Records what the preview found, and — for a clip — writes it into the
   * settings that will become the sidecar.
   *
   * The renderer is the only thing in the app that can read a sound's length:
   * there is no `decodeAudioData` under Node, so the main process cannot sniff
   * it the way it sniffs an Ultra HDR marker. The preview has already decoded
   * the file to draw its waveform, and throwing the answer away meant the
   * Project panel could never show a duration.
   */
  setFacts(facts: AssetFacts | null): void;
  /** Picks a destination. `''` is Automatic. */
  setFolder(folder: string): void;
  /** Moves the destination browser without changing the destination. */
  showFolder(path: string): void;
  /** Opens a folder: it becomes both what is shown and where the batch lands. */
  enterFolder(path: string): void;
  /** Follows both paths through a rename (`to`) or a removal (`null`). */
  followFolder(from: string, to: string | null): void;
  toggle(id: string): void;
  toggleAll(included: boolean): void;
  editSettings(id: string, settings: SettingsDraft): void;
  applyToAll(id: string): void;
  reset(id: string): void;
  /**
   * Runs a button an importer declared.
   *
   * The importer cannot answer these itself — "fit to 1 m" needs the bounding
   * box, which only exists once the file has been opened, and opening files is
   * the preview's job. So the declaration lives with the format and the answer
   * lives here, where both the facts and the settings are in reach.
   */
  runAction(id: string, key: string): void;
  confirm(): Promise<void>;
  cancel(): void;
}

const CLOSED = {
  sessionId: null,
  rows: [],
  selectedId: null,
  facts: null,
  busy: false,
  error: null,
} as const satisfies Partial<ImportState>;

/** The window's import service: the dialog's session, and the refresh of the assets it brings in. */
export function createImportService(
  host: StudioBridge,
  assets: AssetsService,
  notifications: NotificationsService,
): ImportService {
  const store = createStore<ImportState>()(() => ({ ...CLOSED, folder: '', browsePath: '' }));
  const { getState: get, setState: set } = store;
  /** Whoever opened the dialog, waiting for what it imported. */
  let pending: ((result: AssetImportResult | null) => void) | null = null;

  const close = (): void => {
    set(CLOSED);
    pending = null;
  };

  const start = async (open: () => Promise<ImportSessionState>): Promise<AssetImportResult | null> => {
    // A second request replaces the first rather than stacking dialogs, the
    // same rule the prompt and confirm dialogs follow.
    service.cancel();
    set({ busy: true, error: null });

    let session: ImportSessionState;
    try {
      session = await open();
    } catch (cause) {
      set({ busy: false });
      notifications.push({
        kind: 'error',
        title: 'Could not read those files',
        description: cause instanceof Error ? cause.message : String(cause),
      });
      return null;
    }

    // The picker was dismissed, or there was nothing importable in what was
    // dropped. Neither deserves an empty dialog.
    if (session.sessionId === '' || session.files.length === 0) {
      set({ busy: false });
      if (session.sessionId !== '') void host.assets.cancelImport(session.sessionId);
      return null;
    }

    const rows = createRows(session.files);
    return new Promise((resolve) => {
      pending = resolve;
      set({
        sessionId: session.sessionId,
        rows,
        folder: session.folder,
        browsePath: session.folder,
        // Opens on something worth looking at rather than on an unsupported file.
        selectedId: rows.find((row) => row.file.importerId !== null)?.file.id ?? rows[0]?.file.id ?? null,
        facts: null,
        busy: false,
        error: null,
      });
    });
  };

  const service: ImportService = {
    store,

    open: (sourcePaths) => start(() => host.assets.openImport(sourcePaths, assets.store.getState().folder)),
    browse: () => start(() => host.assets.browseAndOpenImport(assets.store.getState().folder)),

    select: (id) => set({ selectedId: id, facts: null }),
    setFacts: (facts) =>
      set((state) => {
        const id = state.selectedId;
        if (facts?.kind !== 'audio' || id === null) return { facts };
        const row = state.rows.find((candidate) => candidate.file.id === id);
        if (!row || row.settings?.kind !== 'audio') return { facts };
        return {
          facts,
          rows: updateRowSettings(state.rows, id, {
            ...row.settings,
            seconds: facts.seconds,
            channels: facts.channels,
            sampleRate: facts.sampleRate,
          }),
        };
      }),
    setFolder: (folder) => set({ folder }),
    showFolder: (path) => set({ browsePath: path }),
    enterFolder: (path) => set({ browsePath: path, folder: path }),

    // Both, and by the same rule: a destination that survived a rename while
    // the browser did not would import into a folder nothing on screen names.
    followFolder: (from, to) =>
      set((state) => ({
        folder: remapFolder(state.folder, from, to),
        browsePath: remapFolder(state.browsePath, from, to),
      })),

    toggle: (id) =>
      set((state) => ({
        rows: state.rows.map((row) =>
          // A file nothing imports cannot be ticked into existence.
          row.file.id === id && row.file.importerId !== null ? { ...row, included: !row.included } : row,
        ),
      })),
    toggleAll: (included) =>
      set((state) => ({
        rows: state.rows.map((row) => ({ ...row, included: included && row.file.importerId !== null })),
      })),

    editSettings: (id, settings) => set((state) => ({ rows: updateRowSettings(state.rows, id, settings) })),
    applyToAll: (id) => set((state) => ({ rows: applySettingsToKin(state.rows, id) })),
    reset: (id) => set((state) => ({ rows: resetRow(state.rows, id) })),

    runAction: (id, key) => {
      const state = get();
      const row = state.rows.find((candidate) => candidate.file.id === id);
      if (!row || row.settings === null) return;

      if (key === FIT_TO_METRE) {
        const facts = state.facts;
        if (facts?.kind !== 'model') return;
        const extent = Math.max(...facts.size);
        if (!Number.isFinite(extent) || extent <= 0) return;
        // The tallest dimension becomes one unit. Not a guess at the true size
        // — a starting point that puts an Unreal export in the same world as
        // the grid, from which a real number is a nudge away rather than a
        // rebuild.
        set({ rows: updateRowSettings(state.rows, id, { ...row.settings, scale: 1 / extent }) });
      }
    },

    confirm: async () => {
      const { sessionId, rows, folder } = get();
      if (sessionId === null) return;
      const resolve = pending;

      set({ busy: true, error: null });
      try {
        const result = await host.assets.commitImport(sessionId, buildImportPlan(rows, folder));
        // The manifest is a cache of what is on disk, and what is on disk just
        // changed. Refreshed before the promise resolves, so a caller reading
        // the new asset back finds it in the store.
        await assets.refresh();
        close();
        resolve?.(result);
        if (result.imported.length > 0) {
          notifications.push({
            kind: 'success',
            title: `Imported ${result.imported.length} asset${result.imported.length === 1 ? '' : 's'}`,
          });
        }
      } catch (cause) {
        set({ busy: false, error: cause instanceof Error ? cause.message : String(cause) });
      }
    },

    cancel: () => {
      const { sessionId } = get();
      const resolve = pending;
      // Nothing was written, so this is a forget rather than an undo.
      if (sessionId !== null) void host.assets.cancelImport(sessionId);
      close();
      resolve?.(null);
    },
  };
  return service;
}

/** The declared fields for a row, or `[]` when nothing imports it. */
export function fieldsFor(registries: CoreRegistries, row: ImportRow) {
  const importer = importerForFile(registries, row.file.fileName);
  if (importer === undefined || row.settings === null) return [];
  return importer.fields(row.settings);
}
