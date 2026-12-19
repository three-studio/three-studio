import {
  emptyLayoutPreferences,
  isRecord,
  type LayoutPreferences,
  type LayoutTemplateRecord,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import type { DockviewApi, SerializedDockview } from 'dockview-react';
import { PANEL_DEFS, panelDef } from '../shell/panelDefs';

/**
 * What the layout service drives of dockview: structural, so that a test hands it
 * a few functions rather than a dock.
 */
export type Dock = Pick<DockviewApi, 'getPanel' | 'addPanel' | 'panels' | 'toJSON' | 'fromJSON'>;

/**
 * The dock's arrangement — the one in use and the ones saved under a name — and
 * the dock itself once it has mounted.
 *
 * Plain fields rather than a store: dockview owns the layout imperatively and
 * publishes nothing to React, so the views that show it (the Window menu's
 * ticks, the Layout menu) read it when they open.
 */
export interface LayoutService {
  /**
   * Reads the layouts, once, before the dock is first drawn.
   *
   * dockview builds its layout synchronously in `onReady`, so an async read at
   * that moment would show the default first and swap it a frame later.
   * Loading up front avoids that flash entirely.
   */
  load(): Promise<void>;
  /** Whether `load` has finished: a window remounted after it need not wait again. */
  loaded(): boolean;
  /** The arrangement in use when the window last changed it, if it is one this build can show. */
  stored(): SerializedDockview | null;
  /** Keeps the arrangement in use, if it shows anything. */
  save(layout: SerializedDockview): void;
  /** Forgets the arrangement in use: the next dock starts from the default. */
  clear(): void;
  /** The layouts saved under a name, by name. */
  templates(): LayoutTemplateRecord[];
  /** Saves under `name`, replacing any template that already uses it. */
  saveTemplate(name: string, layout: SerializedDockview): LayoutTemplateRecord;
  deleteTemplate(id: string): void;
  /** Hands over the dock that mounted; a remounted dock replaces the last. */
  attachDock(dock: Dock): void;
  /** The live dock, or `null` before it has mounted. */
  dock(): Dock | null;
  isPanelOpen(id: string): boolean;
  /** Ids of the panels currently in the layout. */
  openPanelIds(): string[];
  /**
   * Brings a panel to the front, creating it first if it was closed.
   *
   * Play does this for the Viewport, where the game plays. Without the "create
   * it first" half, closing that tab and pressing Play started the game with
   * nothing on screen to show it — running, invisible, and no way to tell.
   */
  showPanel(id: string): void;
  closePanel(id: string): void;
  togglePanel(id: string): void;
  /** The current arrangement, for saving as a template. */
  captureLayout(): SerializedDockview | null;
  /**
   * Replaces the arrangement with a saved one.
   *
   * Returns false if the layout could not be applied — it may name panels this
   * build no longer has. The caller restores the default rather than leaving
   * the user with an empty window.
   */
  applyLayout(layout: unknown): boolean;
}

/** The panels this build can show, by the component key a serialised panel names. */
const KNOWN_COMPONENTS: ReadonlySet<string> = new Set(PANEL_DEFS.map((def) => def.component));

/**
 * The component a serialised panel names, read where dockview's deserializer
 * reads it: its view's content when it has a view, else `contentComponent`.
 */
function componentOf(panel: unknown): unknown {
  if (!isRecord(panel)) return undefined;
  if (panel['view']) {
    const view = panel['view'];
    return isRecord(view) && isRecord(view['content']) ? view['content']['id'] : undefined;
  }
  return panel['contentComponent'];
}

/** How many panels a serialised grid node places, its branches' included. */
function placedViews(node: unknown): number {
  if (!isRecord(node)) return 0;
  const data = node['data'];
  if (node['type'] === 'leaf') return isRecord(data) && Array.isArray(data['views']) ? data['views'].length : 0;
  return Array.isArray(data) ? data.reduce((sum: number, child: unknown) => sum + placedViews(child), 0) : 0;
}

/**
 * True when a layout would actually put something on screen, and only panels
 * this build has.
 *
 * The first half has to be checked on the grid, not on `panels`. A panel that
 * fails to construct is removed from its group but stays in the `panels` map,
 * so the serialised layout looks complete while every group is empty:
 *
 *     panels: { viewport, hierarchy, inspector, ... }   // all five
 *     grid:   leaves with `views: []`                   // none of them placed
 *
 * dockview restores that without complaint, into a window with the right
 * groups, no tabs, no content and no way back except the Window menu. One
 * broken render used to be enough to persist it and break every later start.
 *
 * The second half is checked here rather than left to dockview to refuse, and
 * the refusal is what went wrong. A layout naming a panel this build lacks —
 * every one saved before the Game panel went names `game`, beside the Viewport
 * — makes `fromJSON` throw, but only after it has created and mounted the
 * panels before it in the same group, and its revert removes the panels it
 * had opened, which those were not yet. The Viewport it mounted stayed mounted,
 * off the document, for as long as the dock lived, and nothing remounts the
 * dock at startup: that orphan stopped every Play Full Screen the moment the
 * real stage took the screen, its own having been refused it.
 *
 * What it checks is what can go wrong in a file dockview wrote; the rest of the
 * shape is dockview's to read, and `fromJSON` stays behind a `try`.
 */
export function isUsableLayout(layout: unknown): layout is SerializedDockview {
  if (!isRecord(layout)) return false;

  // Every panel the layout carries, placed or not: dockview writes only the
  // panels it holds, so a layout it wrote carries none it does not place.
  const panels = layout['panels'];
  for (const panel of isRecord(panels) ? Object.values(panels) : []) {
    const component = componentOf(panel);
    if (typeof component !== 'string' || !KNOWN_COMPONENTS.has(component)) return false;
  }

  const grid = layout['grid'];
  return placedViews(isRecord(grid) ? grid['root'] : undefined) > 0;
}

/**
 * The window's layouts, read from and written to the application's data
 * through the host. What an earlier build kept in localStorage is not read:
 * that was application data at another place and format, and it gives way to
 * the default as any other would.
 */
export function createLayoutService(host: StudioBridge): LayoutService {
  let preferences: LayoutPreferences = emptyLayoutPreferences();
  let loaded = false;
  let api: Dock | null = null;

  const persist = (): void => void host.preferences.saveLayouts(preferences);
  const templates = (): LayoutTemplateRecord[] =>
    preferences.templates.slice().sort((a, b) => a.name.localeCompare(b.name));
  const isPanelOpen = (id: string): boolean => api?.getPanel(id) !== undefined;

  const showPanel = (id: string): void => {
    if (!api) return;
    let panel = api.getPanel(id);
    if (!panel) {
      const def = panelDef(id);
      if (!def) return;
      api.addPanel(def.reopen(api));
      panel = api.getPanel(id);
    }
    panel?.api.setActive();
  };
  const closePanel = (id: string): void => api?.getPanel(id)?.api.close();

  return {
    load: async () => {
      preferences = await host.preferences.loadLayouts();
      loaded = true;
    },
    loaded: () => loaded,

    stored: () => (isUsableLayout(preferences.working) ? preferences.working : null),
    save: (layout) => {
      if (!isUsableLayout(layout)) return;
      preferences.working = layout;
      persist();
    },
    clear: () => {
      preferences.working = null;
      persist();
    },

    templates,
    saveTemplate: (name, layout) => {
      const trimmed = name.trim();
      const existing = templates();
      const template: LayoutTemplateRecord = {
        id: existing.find((entry) => entry.name === trimmed)?.id ?? crypto.randomUUID(),
        name: trimmed,
        layout,
        savedAt: Date.now(),
      };
      preferences.templates = [...existing.filter((entry) => entry.name !== trimmed), template];
      persist();
      return template;
    },
    deleteTemplate: (id) => {
      preferences.templates = templates().filter((entry) => entry.id !== id);
      persist();
    },

    attachDock: (next) => {
      api = next;
    },
    dock: () => api,
    isPanelOpen,
    openPanelIds: () => api?.panels.map((panel) => panel.id) ?? [],
    showPanel,
    closePanel,
    togglePanel: (id) => (isPanelOpen(id) ? closePanel(id) : showPanel(id)),
    captureLayout: () => api?.toJSON() ?? null,
    applyLayout: (layout) => {
      if (!api) return false;
      // An empty layout deserialises without complaint and leaves nothing on
      // screen, and one naming a panel this build lacks throws only once it has
      // mounted the panels before it: both are rejected here rather than by the
      // try/catch.
      if (!isUsableLayout(layout)) return false;
      try {
        api.fromJSON(layout);
        return true;
      } catch {
        return false;
      }
    },
  };
}
