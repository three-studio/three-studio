import type { AssetId, EntityId } from '@three-studio/core';
import type { ComponentType } from 'react';
import { createStore } from 'zustand';
import { selectSelection, type DocumentsService } from './documents';
import type { ReadonlyStore } from './store';

/**
 * Requests a gesture makes and a view answers: fields a command writes and a
 * view reads, deliberately **not** an event bus — nothing here is queued, nothing
 * subscribes to a channel, and a view that is not mounted simply never reads
 * them.
 */
export interface UiState {
  /**
   * The entity a view has been asked to put into inline edit, or `null`.
   *
   * Here rather than in the panel's own `useState`, because renaming is the one
   * gesture a command cannot finish: what it does is put a *row* into edit
   * mode, and only the hierarchy has rows. That used to be wired through a
   * mutable module slot in `commands/` — a command registry containing a
   * callback registry — filled by nobody, so `rename.run()` did nothing at all.
   * What it is, is the answer to "which row is being edited", which is a
   * question about the editor and not about the panel that happens to draw it.
   */
  readonly renaming: EntityId | null;
  /**
   * Whether the command palette is up.
   *
   * The same shape as `renaming`: opening it is a gesture, and a gesture reached
   * from a key has to go through the registry or it needs a fourth spelling of
   * "which key does what", which is exactly what the binding table removed.
   */
  readonly paletteOpen: boolean;
  /**
   * How many times Scene Settings… has been asked for.
   *
   * A request to the dock, which `shell/panelFocus.ts` answers by bringing the
   * Inspector forward, like the assets' `revealed`. A count rather than a flag:
   * nothing has to clear it, and a second request while a flag was still set
   * would be no change at all. Not "the selection became empty" either: that
   * happens on every click into empty space, and would pull the Inspector
   * forward each time.
   */
  readonly sceneSettingsRequests: number;
  /**
   * How many times the Console was asked for — by a failed Play's toast, whose
   * details are there and nowhere else.
   *
   * The shape of `sceneSettingsRequests`, for the same reason: a request to the
   * dock, which `shell/panelFocus.ts` answers by bringing the Console forward,
   * reopening it if it was closed. The play session cannot reach the dock, and
   * should not: a view that ran into a failure says so, and the shell decides
   * which panel that brings forward.
   */
  readonly consoleRequests: number;
  /**
   * The dialog the window shows, or `null`.
   *
   * Here, as the palette is, so that a command opens it — from the File and
   * Edit menus as from the palette — and the window draws it. It was the menu
   * bar's own state, which no other gesture could reach.
   */
  readonly dialog: EditorDialog | null;
  /**
   * The asset the Inspector shows, or `null`: a tile or a list row clicked in
   * the Project panel.
   *
   * Beside the documents' selection rather than in it: an asset is no entity of
   * any document, and an undo that brought a selection back would have to know
   * an asset was shown in between. The two exclude each other instead — an
   * asset inspected clears the selection, and a selection made clears the
   * asset —, so the Inspector shows whichever was asked for last.
   */
  readonly inspectedAsset: AssetId | null;
}

/**
 * A dialog, handed over whole by the command that opens it. Nothing registers
 * one: nothing lists the dialogs, and whoever opens one already holds it.
 */
export interface EditorDialog {
  /** Named in the Console if it throws. */
  readonly id: string;
  readonly component: ComponentType<{ readonly onClose: () => void }>;
}

/** The window's chrome as gestures ask for it: a row renamed, the palette, a panel brought forward, a dialog. */
export interface UiService {
  readonly store: ReadonlyStore<UiState>;
  /** Asks whichever view holds this entity to edit its name in place. */
  beginRename(entityId: EntityId): void;
  /** Cleared by the view when the field closes, committed or abandoned. */
  endRename(): void;
  openPalette(): void;
  closePalette(): void;
  requestSceneSettings(): void;
  requestConsole(): void;
  /** Shows a dialog, in place of the one already up. */
  openDialog(dialog: EditorDialog): void;
  closeDialog(): void;
  /** Shows an asset in the Inspector, the documents' selection cleared; `null` for none. */
  inspectAsset(assetId: AssetId | null): void;
}

/** @param documents The window's, whose selection and the asset inspected exclude each other. */
export function createUiService(documents: Pick<DocumentsService, 'store' | 'select'>): UiService {
  const store = createStore<UiState>()(() => ({
    renaming: null,
    paletteOpen: false,
    sceneSettingsRequests: 0,
    consoleRequests: 0,
    dialog: null,
    inspectedAsset: null,
  }));
  const { getState: get, setState: set } = store;
  // An entity selected — a click in the view or the Hierarchy, an undo that
  // brings one back — takes the Inspector over from the asset.
  documents.store.subscribe((state, previous) => {
    const selection = selectSelection(state);
    if (selection !== selectSelection(previous) && selection.length > 0 && get().inspectedAsset !== null) {
      set({ inspectedAsset: null });
    }
  });
  return {
    store,
    beginRename: (renaming) => set({ renaming }),
    endRename: () => set({ renaming: null }),
    openPalette: () => set({ paletteOpen: true }),
    closePalette: () => set({ paletteOpen: false }),
    requestSceneSettings: () => set({ sceneSettingsRequests: get().sceneSettingsRequests + 1 }),
    requestConsole: () => set({ consoleRequests: get().consoleRequests + 1 }),
    openDialog: (dialog) => set({ dialog }),
    closeDialog: () => set({ dialog: null }),
    inspectAsset: (inspectedAsset) => {
      // The selection first: cleared, it is empty, and the asset set after it stays.
      if (inspectedAsset !== null) documents.select([]);
      set({ inspectedAsset });
    },
  };
}
