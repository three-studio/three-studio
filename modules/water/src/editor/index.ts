import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { icon } from './icon';
import { menu } from './menu';
import { overlay } from './overlay';
import { pane } from './pane';

/*
 * Water, the editor part: what the Add menu offers, what the viewport draws
 * about a surface, its row's icon, and the one row of its pane its fields do
 * not give.
 */

/** Registers what the editor shows of a water surface. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.panes.register(pane),
    registries.addMenu.register(menu),
    registries.overlays.register(overlay),
    registries.icons.register(icon),
  ]);
}
