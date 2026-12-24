import { fixedId } from '@three-studio/core';
import { reloadedSince } from '../services/assets';
import { defineWindowService } from '../services/defineWindowService';
import type { WindowService } from '../services/windowService';
import { Audition } from './audition';
import { ClipPeaks } from './peaks';

/** What the window plays when no game runs. */
export interface AudioService extends WindowService {
  readonly store: Audition['store'];
  /** The Project panel's clips and the Inspector's sources, one voice at a time. */
  readonly audition: Audition;
  /** Each clip's shape, measured once, for the Project panel's tiles. */
  readonly peaks: ClipPeaks;
}

export const audioService = defineWindowService<AudioService>({
  id: fixedId('windowService', 'audio'),
  create({ assets, documents, play, project, viewport }) {
    const audition = new Audition({
      assets: project.cache,
      content: () => documents.content(),
      ear: () => (play.store.getState().playState === 'stopped' ? (viewport.current()?.camera ?? null) : null),
    });
    const peaks = new ClipPeaks(project.cache);
    // A clip applied with new settings: its tile's shape measured again, and its
    // audition stopped. The project's service has the cache forget it first.
    let reloadsSeen = 0;
    assets.store.subscribe(({ reloads }) => {
      if (reloads.count === reloadsSeen) return;
      for (const assetId of reloadedSince(reloads, reloadsSeen)) {
        peaks.invalidate(assetId);
        audition.forget(assetId);
      }
      reloadsSeen = reloads.count;
    });
    return { store: audition.store, audition, peaks };
  },
});
