import { combineDisposables, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { icon } from './icon';
import { menu } from './menu';
import { overlay } from './overlay';

/*
 * Particles, the editor part: what the Add menu offers, what the viewport draws
 * about an emitter, and its row's icon. No pane: the type is written as a
 * schema, and the Inspector derives its pane from that.
 */

/** Registers what the editor shows of a particle emitter. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.addMenu.register(menu),
    registries.overlays.register(overlay),
    registries.icons.register(icon),
  ]);
}
