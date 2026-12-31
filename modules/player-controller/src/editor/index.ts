import type { Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { overlay } from './overlay';

/*
 * The player controller, the editor part: what the viewport draws about one.
 * No pane: the Inspector derives it from the type's schema.
 */

/** Registers what the viewport draws about a player controller. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return registries.overlays.register(overlay);
}
