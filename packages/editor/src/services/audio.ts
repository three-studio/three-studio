import type { AssetCache } from '@three-studio/runtime';
import { ClipPeaks } from '../audio/peaks';
import { AudioPreview } from '../audio/preview';
import { reloadedSince, type AssetsService } from './assets';
import type { DocumentsService } from './documents';

/** What the window plays when no game runs. */
export interface AudioService {
  /** The audition: the Project panel's clips and the Inspector's sources, one voice at a time. */
  readonly preview: AudioPreview;
  /** Each clip's shape, measured once, for the Project panel's tiles. */
  readonly peaks: ClipPeaks;
}

/**
 * The window's audio, playing the project's clips from `cache`, and an
 * auditioned source's values from the active document.
 */
export function createAudioService(assets: AssetsService, documents: DocumentsService, cache: AssetCache): AudioService {
  const preview = new AudioPreview({ assets: cache, content: () => documents.content() });
  const peaks = new ClipPeaks(cache);
  // A clip applied with new settings: its tile's shape measured again, and its
  // audition stopped. The project's service has the cache forget it first.
  let reloadsSeen = 0;
  assets.store.subscribe(({ reloads }) => {
    if (reloads.count === reloadsSeen) return;
    for (const assetId of reloadedSince(reloads, reloadsSeen)) {
      peaks.invalidate(assetId);
      preview.forget(assetId);
    }
    reloadsSeen = reloads.count;
  });
  return { preview, peaks };
}
