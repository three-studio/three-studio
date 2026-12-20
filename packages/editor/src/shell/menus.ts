import { fixedId, splitInstancedId, type MenuId } from '@three-studio/core';
import type { MenuEntry } from '@three-studio/ui';
import type { EditorContext } from '../commands/command';
import { addEmpty, deleteSelected, duplicate, group, openCommandPalette, redo, rename, save, undo } from '../commands/editCommands';
import { unpackModel } from '../commands/modelCommands';
import { keepTuning } from '../commands/playCommands';
import {
  applyPrefabOverrides,
  createPrefab,
  instanceInfo,
  revealPrefab,
  revertEntityOverride,
  revertPrefabOverrides,
  selectInstanceOwner,
  selectPrefabInstances,
  unpackPrefab,
} from '../commands/prefabCommands';
import { closeProject, openProject, packageProject, projectSettings, studioSettings } from '../commands/projectCommands';
import {
  deleteScene,
  duplicateScene,
  newScene,
  renameScene,
  revealScene,
  revertScene,
  saveSceneAs,
  sceneSettings,
  setStartScene,
} from '../commands/sceneFileCommands';
import { resetLayout, saveLayout } from '../commands/viewCommands';
import type { EditorRegistries, MenuBarMenu, MenuContent, MenuSection } from '../registries';
import { contained } from '../services/contained';
import { addMenuRows } from './addMenu';
import { commandEntry } from './commandEntry';
import { layoutRows } from './layoutMenu';
import { elsewhereSceneRows, openSceneRows } from './sceneMenu';

/*
 * Every menu is an id that sections fill: the bar's, their submenus, the
 * Hierarchy row's context menu. One mechanism for the three, so a module adds a
 * section to any of them, or a menu to the bar, the way the kernel adds its own.
 *
 * Pure: no React, no subscription, nothing run while a menu is built, so the
 * tests build every menu in node. A menu is built when it opens, from the
 * context read then; the rows are the commands' own (label, key, verdict,
 * state and body).
 */

export const FILE_MENU = fixedId('menu', 'file');
export const EDIT_MENU = fixedId('menu', 'edit');
export const ADD_MENU = fixedId('menu', 'add');
export const SCENE_MENU = fixedId('menu', 'scene');
/** Scene ▸ Open Scene ▸: a row per file. */
export const SCENE_OPEN_MENU = fixedId('menu', 'scene.open');
/** Scene ▸ Open in New Window ▸: a row per file another window can open. */
export const SCENE_ELSEWHERE_MENU = fixedId('menu', 'scene.elsewhere');
export const WINDOW_MENU = fixedId('menu', 'window');
/** Window ▸ Layouts ▸, which the toolbar's Layout ▾ shows as well. */
export const LAYOUTS_MENU = fixedId('menu', 'layouts');
/** A Hierarchy row's, built against the row clicked as the context's primary. */
export const HIERARCHY_ROW_MENU = fixedId('menu', 'hierarchyRow');

/**
 * A menu's rows: its sections by order, those whose `when` refuses left out,
 * one separator between two sections that have rows.
 *
 * An empty section is left out with its separator, so none is ever doubled,
 * first or last; a submenu with no row is left out too. A section names a
 * command by id, and one the registry lacks — a module absent from this build —
 * shows nothing.
 */
export function buildMenu(registries: EditorRegistries, menu: MenuId, ctx: EditorContext): MenuEntry[] {
  const groups = registries.menuSections
    .values()
    .filter((section) => section.menu === menu)
    // Stable: two sections with one order keep the order they registered in.
    .sort((a, b) => a.order - b.order)
    // A section whose condition or rows throw is left out this time, as one
    // that refused, and said once: the rest of the menu still opens.
    .map((section) =>
      contained(
        ctx.services.console,
        { kind: 'menu section', id: section.id },
        () => ((section.when?.(ctx) ?? true) ? section.entries.flatMap((content) => rowsOf(registries, content, ctx)) : []),
        [],
      ),
    )
    .filter((rows) => rows.length > 0);
  return groups.flatMap((rows, index) => (index === 0 ? rows : [null, ...rows]));
}

function rowsOf(registries: EditorRegistries, content: MenuContent, ctx: EditorContext): readonly MenuEntry[] {
  if (typeof content === 'string') {
    const command = registries.commands.get(content);
    return command === undefined ? [] : [commandEntry(command, ctx)];
  }
  if ('submenu' in content) {
    const submenu = buildMenu(registries, content.submenu, ctx);
    return submenu.length === 0 ? [] : [{ label: content.label, submenu }];
  }
  return content.rows(ctx, registries);
}

/**
 * Panels are closable, so the Window menu is the way back. A few come back by
 * themselves when something needs them — the Viewport at Play — and the rest
 * only from here. Every registered panel, in registration order: the kernel's,
 * then a module's. Read when the menu opens: dockview owns the panel list and
 * publishes it to nothing.
 */
function panelRows(ctx: EditorContext, registries: EditorRegistries): MenuEntry[] {
  const { layout } = ctx.services;
  return registries.panels.values().map(({ id, title }) => ({
    label: title,
    checked: layout.isPanelOpen(id),
    onSelect: () => layout.togglePanel(id),
  }));
}

/** Whether the row a Hierarchy menu was opened on is an entity a prefab produced: it belongs to the prefab, not to the scene. */
function produced(ctx: EditorContext): boolean {
  const { primary } = ctx.selection;
  return primary !== null && splitInstancedId(primary) !== null;
}

/** Whether the row a Hierarchy menu was opened on places a prefab. */
function prefabHost(ctx: EditorContext): boolean {
  const { primary } = ctx.selection;
  return primary !== null && instanceInfo(ctx.services, primary) !== null;
}

/** The kernel's menus in the bar. */
export const MENU_BAR: readonly MenuBarMenu[] = [
  { id: FILE_MENU, label: 'File', order: 10 },
  { id: EDIT_MENU, label: 'Edit', order: 20 },
  { id: ADD_MENU, label: 'Add', order: 30 },
  // After Add, the way an object menu follows the insert menu on macOS —
  // Keynote reads File · Edit · Insert · Slide — so Add keeps the place people
  // reach for.
  { id: SCENE_MENU, label: 'Scene', order: 40 },
  { id: WINDOW_MENU, label: 'Window', order: 50 },
];

/** What the kernel's menus hold, by section; a module's sections fall between them by order. */
export const MENU_SECTIONS: readonly MenuSection[] = [
  { id: fixedId('menuSection', 'file.project'), menu: FILE_MENU, order: 10, entries: [openProject.id, closeProject.id] },
  { id: fixedId('menuSection', 'file.package'), menu: FILE_MENU, order: 20, entries: [packageProject.id] },

  { id: fixedId('menuSection', 'edit.palette'), menu: EDIT_MENU, order: 10, entries: [openCommandPalette.id] },
  { id: fixedId('menuSection', 'edit.history'), menu: EDIT_MENU, order: 20, entries: [undo.id, redo.id, keepTuning.id] },
  // Group had no menu entry at all once: it existed as Cmd+G and nowhere a
  // person could discover it.
  { id: fixedId('menuSection', 'edit.selection'), menu: EDIT_MENU, order: 30, entries: [duplicate.id, deleteSelected.id, group.id] },
  // Under Edit, where both Unity and Unreal put it.
  { id: fixedId('menuSection', 'edit.settings'), menu: EDIT_MENU, order: 40, entries: [projectSettings.id, studioSettings.id] },

  // An empty is trivial to make; grouping five objects by dragging them into
  // one is not, which is why Group sits beside it.
  { id: fixedId('menuSection', 'add.empty'), menu: ADD_MENU, order: 10, entries: [addEmpty.id, group.id] },
  { id: fixedId('menuSection', 'add.types'), menu: ADD_MENU, order: 20, entries: [{ rows: addMenuRows }] },

  /*
   * Every scene gesture, grouped by what it acts on: opening a scene, the
   * document against its file, the file, then what the scene is to the
   * project. They were once in two places — New, Save and Save As under File,
   * the rest in a menu that opened from the scene's name and read as a title —
   * and one gesture now has one place, as Godot's Scene menu holds Save Scene.
   */
  {
    id: fixedId('menuSection', 'scene.open'),
    menu: SCENE_MENU,
    order: 10,
    entries: [
      newScene.id,
      { label: 'Open Scene', submenu: SCENE_OPEN_MENU },
      { label: 'Open in New Window', submenu: SCENE_ELSEWHERE_MENU },
    ],
  },
  // Save Scene As… is not ⇧⌘S: that is Save All in every editor that has both.
  { id: fixedId('menuSection', 'scene.document'), menu: SCENE_MENU, order: 20, entries: [save.id, saveSceneAs.id, revertScene.id] },
  { id: fixedId('menuSection', 'scene.file'), menu: SCENE_MENU, order: 30, entries: [duplicateScene.id, renameScene.id, deleteScene.id] },
  // The window's scene to the project, then its own settings, then its file in
  // the file manager — last, the one row that takes the person out of the
  // editor.
  { id: fixedId('menuSection', 'scene.project'), menu: SCENE_MENU, order: 40, entries: [setStartScene.id, sceneSettings.id, revealScene.id] },
  { id: fixedId('menuSection', 'scene.open.files'), menu: SCENE_OPEN_MENU, order: 10, entries: [{ rows: openSceneRows }] },
  { id: fixedId('menuSection', 'scene.elsewhere.files'), menu: SCENE_ELSEWHERE_MENU, order: 10, entries: [{ rows: elsewhereSceneRows }] },

  { id: fixedId('menuSection', 'window.panels'), menu: WINDOW_MENU, order: 10, entries: [{ rows: panelRows }] },
  // Nested rather than flat: the list grows with every layout saved, and would
  // otherwise bury the panel toggles above it.
  { id: fixedId('menuSection', 'window.layouts'), menu: WINDOW_MENU, order: 20, entries: [{ label: 'Layouts', submenu: LAYOUTS_MENU }] },

  { id: fixedId('menuSection', 'layouts.default'), menu: LAYOUTS_MENU, order: 10, entries: [resetLayout.id] },
  { id: fixedId('menuSection', 'layouts.saved'), menu: LAYOUTS_MENU, order: 20, entries: [{ rows: layoutRows }] },
  { id: fixedId('menuSection', 'layouts.save'), menu: LAYOUTS_MENU, order: 30, entries: [saveLayout.id] },

  /*
   * A Hierarchy row's gestures, asked about the row clicked. Creating objects
   * stays in the bar's Add menu. An entity a prefab produced belongs to the
   * prefab: renaming it is an override and works, adding or removing one is a
   * change to the asset — so it gets its own sections rather than rows that
   * silently do nothing.
   */
  {
    id: fixedId('menuSection', 'hierarchy.entity'),
    menu: HIERARCHY_ROW_MENU,
    order: 10,
    when: (ctx) => !produced(ctx),
    entries: [rename.id, duplicate.id, deleteSelected.id],
  },
  {
    id: fixedId('menuSection', 'hierarchy.instance'),
    menu: HIERARCHY_ROW_MENU,
    order: 20,
    when: prefabHost,
    entries: [selectPrefabInstances.id, revealPrefab.id],
  },
  {
    id: fixedId('menuSection', 'hierarchy.overrides'),
    menu: HIERARCHY_ROW_MENU,
    order: 30,
    when: prefabHost,
    entries: [applyPrefabOverrides.id, revertPrefabOverrides.id, unpackPrefab.id, createPrefab.id],
  },
  {
    // Left out rather than greyed, because it applies to almost nothing: an
    // entity that still draws a whole file. Kept, greyed, while it only waits
    // for Stop: a row that vanished at Play would say nothing about why.
    id: fixedId('menuSection', 'hierarchy.model'),
    menu: HIERARCHY_ROW_MENU,
    order: 40,
    when: (ctx) => unpackModel.can(ctx) || unpackModel.waitsForStop(ctx),
    entries: [unpackModel.id],
  },
  {
    id: fixedId('menuSection', 'hierarchy.prefab'),
    menu: HIERARCHY_ROW_MENU,
    order: 50,
    when: (ctx) => !produced(ctx) && !prefabHost(ctx),
    entries: [createPrefab.id],
  },
  {
    id: fixedId('menuSection', 'hierarchy.produced'),
    menu: HIERARCHY_ROW_MENU,
    order: 60,
    when: produced,
    entries: [rename.id, revertEntityOverride.id],
  },
  {
    id: fixedId('menuSection', 'hierarchy.owner'),
    menu: HIERARCHY_ROW_MENU,
    order: 70,
    when: produced,
    entries: [selectInstanceOwner.id, revealPrefab.id],
  },
];
