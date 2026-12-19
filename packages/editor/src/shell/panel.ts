import { fixedId, type PanelId } from '@three-studio/core';
import type { AddPanelOptions } from 'dockview-react';
import { createContext, useContext, type ComponentType } from 'react';

/*
 * What a panel is to the editor: a title, a component and a place to open in.
 *
 * Data a module writes with no dock in sight. The dock is a library of the
 * editor's, and a panel that took its props or called its API would tie every
 * module to it: a panel reads its own state with `usePanel()`, and its place is
 * turned into the dock's options here, once.
 *
 * Below the services: the layout service reads it, so it imports neither
 * `registries.ts` nor a service.
 */

/** Where a panel opens on its own: beside the first of `beside` that is open, else `otherwise`. */
export interface PanelPlace {
  readonly beside: readonly {
    readonly panel: PanelId;
    readonly direction: 'within' | 'left' | 'right' | 'above' | 'below';
  }[];
  /** An edge of the window, or one more tab of the active group. */
  readonly otherwise: 'left' | 'right' | 'above' | 'below' | 'active';
}

export interface Panel {
  readonly id: PanelId;
  readonly title: string;
  /** Takes no props: what it needs of its tab it reads with `usePanel()`. */
  readonly component: ComponentType;
  /** Where it opens on its own: from the Window menu, or brought forward by what needs it (Play, a reveal). */
  readonly place: PanelPlace;
}

/** What a panel's component knows of its tab. */
export interface PanelState {
  /**
   * Whether its tab is on screen. The panel's box does not say: the dock parks
   * a tab behind another at full size, so a panel drawing each frame would go
   * on drawing unseen.
   */
  readonly visible: boolean;
}

/** Provided by the dock around each panel it mounts. */
export const PanelContext = createContext<PanelState>({ visible: true });

/** The panel's own state, for its component. */
export function usePanel(): PanelState {
  return useContext(PanelContext);
}

/**
 * The dock's options for opening `panel` on its own, among the panels already
 * open: `isOpen` is all it asks of the dock, so a test needs none.
 *
 * The component key is the panel's id: one name for both, which is what a
 * saved layout names.
 */
export function panelOptions(panel: Panel, isOpen: (id: PanelId) => boolean): AddPanelOptions {
  const options = { id: panel.id, component: panel.id, title: panel.title };
  const sibling = panel.place.beside.find(({ panel: id }) => isOpen(id));
  if (sibling !== undefined) {
    return { ...options, position: { referencePanel: sibling.panel, direction: sibling.direction } };
  }
  const { otherwise } = panel.place;
  return otherwise === 'active' ? options : { ...options, position: { direction: otherwise } };
}

/*
 * The kernel's panels, by the names every saved layout already holds them
 * under: renaming one would reset every layout that names it.
 */
export const VIEWPORT_PANEL = fixedId('panel', 'viewport');
export const HIERARCHY_PANEL = fixedId('panel', 'hierarchy');
export const INSPECTOR_PANEL = fixedId('panel', 'inspector');
export const PROJECT_PANEL = fixedId('panel', 'project');
export const CONSOLE_PANEL = fixedId('panel', 'console');
