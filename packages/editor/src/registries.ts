import {
  Registry,
  type AssetKind,
  type CommandId,
  type ComponentTypeId,
  type HierarchyDecorationId,
  type MenuId,
  type MenuSectionId,
  type PanelId,
  type RowButtonId,
  type SettingScope,
  type SettingsCategoryId,
  type ToolbarItemId,
  type ViewportToolId,
  type WindowServiceId,
} from '@three-studio/core';
import { createRuntimeRegistries } from '@three-studio/runtime';
import type { Icon, MenuEntry } from '@three-studio/ui';
import type { ComponentType } from 'react';
import type { AssetKindView } from './assets/kindView';
import type { Command, EditorContext } from './commands/command';
import type { AddMenuGroup, HierarchyIcon } from './components/registry';
import type { PaneExtension } from './inspector/fields';
import type { HierarchyDecoration, RowButton } from './panels/hierarchyContributions';
import type { WindowServiceDefinition } from './services/defineWindowService';
import type { SettingDrawer } from './settings/drawer';
import type { Panel } from './shell/panel';
import type { ViewportTool } from './tools/tool';
import type { ViewportRegistries } from './viewport/viewportRegistries';

/**
 * What the editor knows by registration, on top of what the runtime does: the
 * gestures a person can ask for by name, the menus and bars that show them, and what each component type shows in
 * the Inspector, offers the Add menu, draws in the viewport and gives its row in
 * the Hierarchy.
 *
 * Each was a table written out type by type — `COMPONENT_PANES`, `ADD_MENUS`,
 * `OVERLAYS`, `ICON_PRIORITY` — total over a closed union, so that a type
 * could only be added by editing all four inside this package. A registry is
 * filled from outside: a type's editor part registers what it has, and a type
 * that has nothing to say in one of them registers nothing there.
 *
 * In a file that imports no type's part, and that matters: the viewport, the
 * commands and the stores read these registries, and the parts are written
 * with all three. The activation that lists the parts is `activate.ts`.
 */
/** One of the menu bar's menus: what it is called, and where it sits among the others. */
export interface MenuBarMenu {
  readonly id: MenuId;
  readonly label: string;
  /** Left to right, smallest first: the kernel's go by tens, File at 10 and Window at 50. */
  readonly order: number;
}

/**
 * One row, or several, of a menu section.
 *
 * - A command, by id: its label, key, verdict and state, read when the menu is
 *   built. One the registry lacks — a module's, absent from this build — shows
 *   nothing.
 * - A submenu, by the menu id its own sections fill; left out when it has no
 *   row, as a heading that opens an empty list says nothing.
 * - Rows built with the menu, for what no list of commands can say: one per
 *   scene file, per saved layout, per Add group, per panel.
 */
export type MenuContent =
  | CommandId
  | { readonly label: string; readonly submenu: MenuId }
  | { readonly rows: (ctx: EditorContext, registries: EditorRegistries) => readonly MenuEntry[] };

/**
 * A group of rows in a menu, set apart from the next by a separator: the unit
 * a module adds. Never a row inside another's section, so that a kernel group
 * — Undo, Redo, Keep Tuned Values — stays together whatever a module adds.
 */
export interface MenuSection {
  readonly id: MenuSectionId;
  readonly menu: MenuId;
  /** Top to bottom, smallest first; two sections with one order keep the order they were registered in. */
  readonly order: number;
  /** Asked when the menu is built; a section it refuses is left out, its separator with it. */
  readonly when?: (ctx: EditorContext) => boolean;
  readonly entries: readonly MenuContent[];
}

/**
 * Where a toolbar item sits: a closed set, since each bar knows where its groups
 * go. The main toolbar's centre (the transport, dead centre), off the centre's
 * right edge (which keeps the centre centred) and its end; the edit view's
 * header, its tools and its right; the play bar's left and right; the Project
 * panel's bar, after Import — what makes an asset, in the open folder — and
 * before its grid and list buttons; the status bar's start and end;
 * over the Viewport's stage — a bar across its top, its corners, its centre
 * and its foot —, where each item reads `useStage()` to decide whether it shows;
 * and the last lines of the stats box there, about the scene being edited
 * (`StatsLine`), which the game does not show.
 */
export type ToolbarPlace =
  | 'main.centre'
  | 'main.beside'
  | 'main.end'
  | 'edit.tools'
  | 'edit.view'
  | 'play.status'
  | 'play.view'
  | 'project.create'
  | 'project.view'
  | 'status.start'
  | 'status.end'
  | 'stage.bar'
  | 'stage.topLeft'
  | 'stage.top'
  | 'stage.topRight'
  | 'stage.centre'
  | 'stage.bottom'
  | 'stage.stats';

/**
 * A control in one of the editor's bars: a command's button — its label, key,
 * verdict and state the command's, its icon the item's — or a control of its own,
 * where its geometry or its widget is the point (the transport's three slots,
 * the device button, the handle space's split button).
 */
export interface ToolbarItem {
  readonly id: ToolbarItemId;
  readonly place: ToolbarPlace;
  /** Left to right within its place, smallest first; ties keep the order they registered in. */
  readonly order: number;
  readonly show:
    | { readonly command: CommandId; readonly icon: Icon; readonly hint?: string }
    | { readonly component: ComponentType };
}

/**
 * A page of the settings view: its entry in the list, and what it draws that
 * its settings' fields cannot.
 */
export interface SettingsCategory {
  readonly id: SettingsCategoryId;
  readonly label: string;
  /** The list's group it sits in: the project's pages, then Three Studio's. */
  readonly scope: SettingScope;
  /** Top to bottom within its group, smallest first: the kernel's go by tens. */
  readonly order: number;
  /** Drawn above the category's rows: what is no setting — the Project page's name, engine version and scenes. */
  readonly page?: ComponentType;
  /** Rows in place of a setting's derived one: a list, a scene, a choice read live. */
  readonly drawers?: readonly SettingDrawer[];
}

export interface EditorRegistries extends ViewportRegistries {
  /**
   * Every command, the kernel's first: what a menu, a toolbar, a key and the
   * palette name a gesture by. Read in registration order, which is the
   * palette's.
   */
  readonly commands: Registry<CommandId, Command>;
  /** The menu bar's menus; the bar lists them by order. */
  readonly menuBar: Registry<MenuId, MenuBarMenu>;
  /** What every menu holds — the bar's, their submenus, the context menus — by section. */
  readonly menuSections: Registry<MenuSectionId, MenuSection>;
  /** What the main toolbar, the edit view's header, the play bar, the Project panel's bar, the status bar and the stage hold, by place. */
  readonly toolbar: Registry<ToolbarItemId, ToolbarItem>;
  /** The dock's panels, the kernel's first: the Window menu lists them in this order. */
  readonly panels: Registry<PanelId, Panel>;
  /** The edit view's tools, the kernel's four first: the tool group lists them in this order. */
  readonly tools: Registry<ViewportToolId, ViewportTool>;
  /** The settings view's pages; each setting is shown on its category's. */
  readonly settingsCategories: Registry<SettingsCategoryId, SettingsCategory>;
  /** What a type adds to the pane derived from its schema. */
  readonly panes: Registry<ComponentTypeId, PaneExtension>;
  readonly addMenu: Registry<ComponentTypeId, AddMenuGroup>;
  readonly icons: Registry<ComponentTypeId, HierarchyIcon>;
  /** What marks a Hierarchy row — a tint, its problems —, asked for the rows on screen in this order. */
  readonly hierarchyDecorations: Registry<HierarchyDecorationId, HierarchyDecoration>;
  /** The buttons after a Hierarchy row's name, the kernel's eye and trash first, in this order. */
  readonly rowButtons: Registry<RowButtonId, RowButton>;
  /** How each asset kind shows in the Project panel and the import dialog: its icon, thumbnail, line, preview, open. */
  readonly assetKindViews: Registry<AssetKind, AssetKindView>;
  /** What a module makes once for each window, after the kernel's services: its audition, its compiled scripts. */
  readonly windowServices: Registry<WindowServiceId, WindowServiceDefinition>;
}

/** The editor's registries, empty. A root fills them by activating, layer by layer. */
export function createEditorRegistries(): EditorRegistries {
  return {
    ...createRuntimeRegistries(),
    commands: new Registry('command'),
    menuBar: new Registry('menu'),
    menuSections: new Registry('menu section'),
    toolbar: new Registry('toolbar item'),
    panels: new Registry('panel'),
    tools: new Registry('viewport tool'),
    settingsCategories: new Registry('settings category'),
    panes: new Registry('pane'),
    addMenu: new Registry('Add menu group'),
    overlays: new Registry('viewport overlay'),
    worldOverlays: new Registry('world overlay'),
    icons: new Registry('Hierarchy icon'),
    hierarchyDecorations: new Registry('Hierarchy decoration'),
    rowButtons: new Registry('row button'),
    assetKindViews: new Registry('asset kind view'),
    windowServices: new Registry('window service'),
  };
}
