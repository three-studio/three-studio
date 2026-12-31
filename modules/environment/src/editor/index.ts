import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { icons } from './icons';
import { menus } from './menu';

/* What surrounds a scene, the editor part: what the Add menu offers and the rows' icons. Its panes are its types' fields. */

/** Registers what the editor shows of the three types. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    ...menus.map((menu) => registries.addMenu.register(menu)),
    ...icons.map((icon) => registries.icons.register(icon)),
  ]);
}
