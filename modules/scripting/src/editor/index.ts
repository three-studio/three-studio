import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { newScript } from './commands';
import { overlay } from './overlay';
import { pane } from './pane';
import { scriptsService } from './service';
import { toolbarItem } from './toolbar';
import { view } from './view';

/*
 * Scripting, the editor part: a script's pane and the properties it declares,
 * its files in the Project panel, and the window's scripts, compiled before each
 * Play. No Add menu: a script is only ever attached to an entity.
 */

/** Registers what the editor shows of scripts, and what each window compiles. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.panes.register(pane),
    registries.overlays.register(overlay),
    registries.commands.register(newScript),
    registries.toolbar.register(toolbarItem),
    registries.assetKindViews.register(view),
    registries.windowServices.register(scriptsService),
  ]);
}
