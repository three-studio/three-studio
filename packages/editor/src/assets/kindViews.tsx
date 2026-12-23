import {
  assetUrl,
  createAudioSourceEntity,
  createComponentForEntity,
  createModelEntity,
  hasImagePreview,
  type AssetEntry,
  type AssetId,
} from '@three-studio/core';
import { tooltip } from '@three-studio/ui';
import { Atom, Box, Boxes, FileCode, Image, Palette, Play, Sparkles, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { drawPeaks } from '../audio/waveform';
import { dropParent, dropPosition, placeTemplate } from '../commands/placeEntity';
import { instantiatePrefab } from '../commands/prefabCommands';
import { useServices } from '../servicesContext';
import type { AssetKindView } from './kindView';

/**
 * A texture an `<img>` decodes, drawn through the asset protocol. Not every
 * texture: an `.hdr` is one an `<img>` cannot open, and it drew a broken tile —
 * hence `hasImagePreview` rather than the kind. Without it, the icon.
 */
function TextureThumbnail({ asset }: { asset: AssetEntry }) {
  if (!hasImagePreview(asset)) return <Image size={22} strokeWidth={1.25} className="text-ink-muted" />;
  return (
    <img src={assetUrl(asset.path, asset.hash)} alt="" className="min-h-0 flex-1 object-contain" style={{ imageRendering: 'auto' }} />
  );
}

/**
 * A clip's shape on its tile, measured only once the tile is actually on screen.
 *
 * On screen, and not merely mounted: the grid is not virtualised, so opening a
 * folder of two hundred sounds mounts two hundred tiles in one go, and decoding
 * is the expensive half of this — the very cost `AudioClipCache` keeps a byte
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
  const { audio } = useServices();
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
      void audio.peaks.peaks(assetId).then((measured) => {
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
  }, [audio, assetId]);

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
          const { preview } = services.audio;
          if (preview.assetId === asset.id) preview.stop();
          else preview.playClip(asset.id);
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
export function audioDetail(asset: AssetEntry): string | null {
  const settings = asset.settings;
  if (settings.kind !== 'audio' || settings.facts === null) return null;
  const { channels, sampleRate } = settings.facts;
  const seconds = Math.max(0, settings.facts.seconds);
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return [`${minutes}:${String(rest).padStart(2, '0')}`, channels === 1 ? 'mono' : 'stereo', `${Math.round(sampleRate / 1000)} kHz`].join(' · ');
}

/**
 * The kernel's eight kinds as the editor shows them. The previews are imported
 * when first asked for: the model's pulls in the loaders, which a dialog of
 * PNGs should not pay for, and is a chunk of its own in the build.
 */
export const KERNEL_ASSET_KIND_VIEWS: readonly AssetKindView[] = [
  {
    id: 'texture',
    icon: Image,
    thumbnail: TextureThumbnail,
    preview: async () => new (await import('../import/preview/ImagePreview')).ImagePreview(),
  },
  {
    id: 'model',
    icon: Box,
    preview: async () => new (await import('../import/preview/ModelPreview')).ModelPreview(),
    place: (asset, at, ctx) => {
      const template = createModelEntity(asset.id, asset.name);
      // What *Generate colliders* asks for: the Collider Add Component gives a
      // model, a mesh built from its triangles, in the same undo step. A model
      // is one entity until it is unpacked, every node of it its own, so one
      // collider covers it all; Unpack hands each piece a copy. The model's view
      // names the collider: render3d's and physics' coupling, until both are
      // modules of their own.
      if (asset.settings.kind === 'model' && asset.settings.generateColliders) {
        template.components.push(createComponentForEntity(ctx.registries, 'collider', template.components));
      }
      placeTemplate(ctx.services.documents, template, at);
    },
  },
  {
    id: 'audio',
    icon: Volume2,
    thumbnail: ClipThumbnail,
    detail: audioDetail,
    preview: async () => new (await import('../import/preview/AudioPreview')).AudioPreview(),
    place: (asset, at, ctx) => placeTemplate(ctx.services.documents, createAudioSourceEntity(asset.id, asset.name), at),
  },
  {
    id: 'prefab',
    icon: Boxes,
    // Unity opens a prefab on double-click; the other kernel kinds have no
    // second action worth guessing at.
    open: (asset, services) => services.documents.openPrefab(asset.id),
    place: (asset, at, ctx) => instantiatePrefab(ctx.services, asset.id, dropPosition(at), dropParent(at)),
  },
  { id: 'material', icon: Palette },
  { id: 'physicsMaterial', icon: Atom },
  { id: 'shader', icon: Sparkles },
  { id: 'script', icon: FileCode },
];
