import { ClipPeaks } from '../audio/peaks';
import { AudioPreview } from '../audio/preview';
import { reloadedSince, type AssetsService } from './assets';
import type { DocumentsService } from './documents';

/** What the window plays, and the one audio context it plays it on. */
export interface AudioService {
  /**
   * The one audio context the window owns, made on first ask; `null` where
   * there is no Web Audio at all, which the caller must tolerate.
   *
   * One, and not one per thing that wants to make a sound. A browser caps how
   * many contexts a page may have — Chrome around six — and, far worse, each
   * one has to be started by its own user gesture. Two contexts means two
   * chances to be silent for a reason nothing reports.
   *
   * Independence between the preview and the running game is bought with a
   * gain node each instead: `AudioEngine` takes a `destination`, so two engines
   * on this one context cannot hear each other.
   *
   * The import dialog is the deliberate exception. Its audio preview keeps a
   * context of its own and closes it on dispose, because it works on a file
   * that is not an asset yet, and an abandoned import must leave nothing
   * behind.
   */
  context(): AudioContext | null;
  /** The audition: the Project panel's clips and the Inspector's sources, one voice at a time. */
  readonly preview: AudioPreview;
  /** Each clip's shape, measured once, for the Project panel's tiles. */
  readonly peaks: ClipPeaks;
}

/**
 * The window's audio, reading the project's files through the assets service's
 * resolver, and an auditioned source's values from the active document.
 */
export function createAudioService(assets: AssetsService, documents: DocumentsService): AudioService {
  let shared: AudioContext | null = null;
  const context = (): AudioContext | null => {
    if (shared === null && typeof AudioContext !== 'undefined') shared = new AudioContext();
    return shared;
  };
  const { resolver } = assets;
  const preview = new AudioPreview({ context, resolver, content: () => documents.content() });
  const peaks = new ClipPeaks({ context, resolver });
  // A clip applied with new settings: its tile's shape measured again, and its
  // audition stopped and decoded afresh.
  let reloadsSeen = 0;
  assets.store.subscribe(({ reloads }) => {
    if (reloads.count === reloadsSeen) return;
    for (const assetId of reloadedSince(reloads, reloadsSeen)) {
      peaks.invalidate(assetId);
      preview.forget(assetId);
    }
    reloadsSeen = reloads.count;
  });
  return { context, preview, peaks };
}
