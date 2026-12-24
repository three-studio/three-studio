import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import type { EditorRegistries } from '@three-studio/editor';
import { menu as listenerMenu } from './audioListener/menu';
import { overlay as listenerOverlay } from './audioListener/overlay';
import { menu as sourceMenu } from './audioSource/menu';
import { overlay as sourceOverlay } from './audioSource/overlay';
import { pane as sourcePane } from './audioSource/pane';
import { icons } from './icons';
import { audioService } from './service';
import { AuditionVolume } from './toolbar';
import { audioView } from './view';

/* Audio, the editor part: what the window shows of sources, ears and clips, and its audition. */

/** Registers what the editor shows of audio, and its audition. Disposing takes it out again. */
export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.panes.register(sourcePane),
    // The source first: in the submenu they share, the one an author reaches for.
    registries.addMenu.register(sourceMenu),
    registries.addMenu.register(listenerMenu),
    registries.overlays.register(sourceOverlay),
    registries.overlays.register(listenerOverlay),
    ...icons.map((icon) => registries.icons.register(icon)),
    registries.assetKindViews.register(audioView),
    registries.windowServices.register(audioService),
    registries.toolbar.register({
      id: fixedId('toolbarItem', 'audio.volume'),
      place: 'project.view',
      order: 10,
      show: { component: AuditionVolume },
    }),
  ]);
}
