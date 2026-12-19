import { Registry, type CommandId, type ComponentTypeId } from '@three-studio/core';
import { createRuntimeRegistries } from '@three-studio/runtime';
import type { Command } from './commands/command';
import type { AddMenuGroup, HierarchyIcon } from './components/registry';
import type { PaneExtension } from './inspector/fields';
import type { ViewportRegistries } from './viewport/viewportRegistries';

/**
 * What the editor knows by registration, on top of what the runtime does: the
 * gestures a person can ask for by name, and what each component type shows in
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
export interface EditorRegistries extends ViewportRegistries {
  /**
   * Every command, the kernel's first: what a menu, a toolbar, a key and the
   * palette name a gesture by. Read in registration order, which is the
   * palette's.
   */
  readonly commands: Registry<CommandId, Command>;
  /** What a type adds to the pane derived from its schema. */
  readonly panes: Registry<ComponentTypeId, PaneExtension>;
  readonly addMenu: Registry<ComponentTypeId, AddMenuGroup>;
  readonly icons: Registry<ComponentTypeId, HierarchyIcon>;
}

/** The editor's registries, empty. A root fills them by activating, layer by layer. */
export function createEditorRegistries(): EditorRegistries {
  return {
    ...createRuntimeRegistries(),
    commands: new Registry('command'),
    panes: new Registry('pane'),
    addMenu: new Registry('Add menu group'),
    overlays: new Registry('viewport overlay'),
    icons: new Registry('Hierarchy icon'),
  };
}
