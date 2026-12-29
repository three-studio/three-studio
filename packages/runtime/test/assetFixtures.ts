import { assetKindForFile, defaultSettings, type AssetId, type CoreRegistries } from '@three-studio/core';
import { Texture, TextureLoader } from 'three/webgpu';
import { vi } from 'vitest';
import { signalKind } from '../../../test/samples/core';
import type { AssetResolver } from '../src/assets/AssetResolver';

/*
 * Files for the asset cache to load in Node, each landing when a test says:
 * signals over a stand-in for the network, and images answered by one for the
 * browser's decoder, which Node does not have.
 */

/** A project's files for its cache: the URL of each, and the settings the import of a file of that name gives it. */
export function filesOf(registries: CoreRegistries, url: (assetId: AssetId) => string | null): AssetResolver {
  return {
    url,
    settings: (assetId) => {
      const [file = ''] = (url(assetId) ?? '').split('?');
      const kind = assetKindForFile(registries, file);
      return kind === undefined ? null : defaultSettings(registries, kind, file);
    },
  };
}

/** A project whose every asset is a signal in a file of its own, at its kind's level or at these: for `stubFiles`. */
export const signalFiles = (levels: ReadonlyMap<AssetId, number> = new Map()): AssetResolver => ({
  url: (assetId) => `file:///${assetId}.signal`,
  settings: (assetId) => {
    const settings = signalKind.create();
    return { ...settings, level: levels.get(assetId) ?? settings.level };
  },
});

/** One file asked of the stand-in network. */
export interface FileLoad {
  readonly url: string;
  /** Lands the file, as its download would. Once. */
  land(): void;
  /** Says it is not there. */
  fail(): void;
}

/** Files without a server: each one `fetch` asks for lands on the next task, with nothing in it, or, with `manual`, when the test says. */
export function stubFiles(options: { readonly manual?: boolean } = {}): readonly FileLoad[] {
  const loads: FileLoad[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    (file) =>
      new Promise((resolve) => {
        const answer = (status: number): void => resolve(new Response(null, { status }));
        loads.push({ url: String(file), land: () => answer(200), fail: () => answer(404) });
        if (options.manual !== true) setTimeout(() => answer(200), 0);
      }),
  );
  return loads;
}

/** The browser's event for a download's progress, which three's `FileLoader` sends as each chunk arrives. */
export class ProgressEvent extends Event {
  readonly lengthComputable: boolean;
  readonly loaded: number;
  readonly total: number;

  constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
    super(type);
    this.lengthComputable = init.lengthComputable ?? false;
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
}

/** One image asked of the stand-in decoder. */
export interface ImageLoad {
  readonly url: string;
  /** What the loader handed back at once, before any pixel: the cache's master. */
  readonly texture: Texture;
  /** Lands the image, as a browser's `onload` would. Once. */
  land(): void;
  /** Says it cannot be read, as a browser's `onerror` would. */
  fail(): void;
}

/**
 * `TextureLoader` without a DOM.
 *
 * Each load answers with a texture at once and lands it on the next task, as a
 * browser decodes an `<img>` — or, with `manual`, when the test says. The image
 * itself stays empty: what is under test is who holds the texture and when it
 * is told, not the pixels.
 */
export function stubImages(options: { readonly manual?: boolean } = {}): readonly ImageLoad[] {
  const loads: ImageLoad[] = [];
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation((url, onLoad, _onProgress, onError) => {
    const texture = new Texture<HTMLImageElement>();
    let landed = false;
    const land = (): void => {
      if (landed) return;
      landed = true;
      texture.needsUpdate = true;
      onLoad?.(texture);
    };
    loads.push({ url, texture, land, fail: () => onError?.(new Error('unreadable')) });
    if (options.manual !== true) setTimeout(land, 0);
    return texture;
  });
  return loads;
}

/** Has every file asked by `fetch` be this one. */
export function serveFile(file: Buffer<ArrayBuffer>): void {
  vi.stubGlobal('ProgressEvent', ProgressEvent);
  vi.stubGlobal('fetch', async () => new Response(file));
}

/**
 * Has every file asked by `fetch` be a Radiance image of two pixels, which three's own reader reads.
 *
 * Under eight pixels a line is written plain, a byte per channel and one for
 * the exponent the three share.
 */
export function serveSkies(): void {
  const header = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n');
  serveFile(Buffer.concat([header, Buffer.from([128, 64, 32, 130, 255, 255, 255, 128])]));
}
