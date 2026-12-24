import { createAudioSourceEntity, type AssetEntry, type AssetId } from '@three-studio/core';
import { tooltip } from '@three-studio/ui';
import { Play, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AssetKindView } from '../assets/kindView';
import { placeTemplate } from '../commands/placeEntity';
import { useServices } from '../servicesContext';
import { audioService } from './service';
import { drawPeaks } from './waveform';

/**
 * A clip's shape on its tile, measured only once the tile is actually on screen.
 *
 * On screen, and not merely mounted: the grid is not virtualised, so opening a
 * folder of two hundred sounds mounts two hundred tiles in one go, and decoding
 * is the expensive half of this — the very cost `clipLoader` keeps a byte
 * budget for. An `IntersectionObserver` reduces that to the handful somebody is
 * looking at, and `ClipPeaks` keeps the answer so scrolling back is free.
 *
 * The canvas is laid out from the start even while blank, because an element
 * with no box never intersects anything and would wait for a decode that its own
 * hiding had prevented. The icon sits over it until there are peaks, and stays
 * for good when there are none: a file this browser cannot decode is not a
 * broken tile.
 */
function ClipWaveform({ assetId }: { assetId: AssetId }) {
  const { peaks: shapes } = audioService.of(useServices());
  const canvas = useRef<HTMLCanvasElement>(null);
  const peaks = useRef<Float32Array | null>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;

    const paint = () => {
      if (peaks.current === null) return;
      // Height from the box rather than the attribute: the bitmap then matches
      // the CSS size exactly, instead of being scaled into it.
      drawPeaks(element, peaks.current, { height: Math.max(1, element.clientHeight) });
    };

    let cancelled = false;
    const onScreen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      onScreen.disconnect();
      void shapes.peaks(assetId).then((measured) => {
        if (cancelled || measured === null) return;
        peaks.current = measured;
        setDrawn(true);
        paint();
      });
    });
    onScreen.observe(element);

    // A canvas is sized in CSS over a pixel buffer, so a grid that reflows leaves
    // the waveform drawn at the old width — stretched or cut. The import dialog
    // watches its panel for the same reason.
    const resized = new ResizeObserver(paint);
    resized.observe(element);

    return () => {
      cancelled = true;
      onScreen.disconnect();
      resized.disconnect();
    };
  }, [shapes, assetId]);

  return (
    <div className="relative flex min-h-0 w-full flex-1 items-center justify-center">
      <canvas ref={canvas} className="h-full w-full" />
      {!drawn && <Volume2 size={22} strokeWidth={1.25} className="absolute text-ink-muted" />}
    </div>
  );
}

/**
 * The waveform, and the Audition button in the tile's corner — a sibling of the
 * waveform rather than inside it, so it sits against the tile's edge.
 */
function ClipThumbnail({ asset }: { asset: AssetEntry }) {
  const services = useServices();
  return (
    <>
      <ClipWaveform assetId={asset.id} />
      <button
        type="button"
        aria-label="Audition this clip"
        {...tooltip('Audition this clip')}
        // On a button and not on the tile itself: a panel that plays whatever
        // the pointer passes over is unbearable within three minutes, and a
        // panel that plays on selection makes arrow-key browsing a cacophony.
        onClick={(event) => {
          event.stopPropagation();
          const { audition, store } = audioService.of(services);
          if (store.getState().assetId === asset.id) audition.stop();
          else audition.playClip(asset.id);
        }}
        className="absolute bottom-0.5 right-0.5 rounded-sm bg-surface-2/80 p-1 text-ink-dim opacity-0 hover:text-accent group-hover:opacity-100"
      >
        <Play size={11} />
      </button>
    </>
  );
}

/**
 * A clip's length, channels and rate, when the sidecar knows them.
 *
 * `null` rather than a placeholder: a file adopted by the scan never went
 * through the dialog that decodes it, and there is no `decodeAudioData` under
 * Node for the main process to fill the gap with. Saying nothing is the
 * honest answer, and the numbers appear the day the file is imported properly.
 */
function audioDetail(asset: AssetEntry): string | null {
  const settings = asset.settings;
  if (settings.kind !== 'audio' || settings.facts === null) return null;
  const { channels, sampleRate } = settings.facts;
  const seconds = Math.max(0, settings.facts.seconds);
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return [`${minutes}:${String(rest).padStart(2, '0')}`, channels === 1 ? 'mono' : 'stereo', `${Math.round(sampleRate / 1000)} kHz`].join(' · ');
}

/** A clip in the Project panel and the import dialog; its preview, which decodes, is imported when first asked for. */
export const audioView: AssetKindView = {
  id: 'audio',
  icon: Volume2,
  thumbnail: ClipThumbnail,
  detail: audioDetail,
  preview: async () => new (await import('../import/preview/AudioPreview')).AudioPreview(),
  place: (asset, at, ctx) => placeTemplate(ctx.services.documents, createAudioSourceEntity(asset.id, asset.name), at),
};
