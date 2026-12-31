import type { AssetId, Disposable } from '@three-studio/core';
import { DataTexture, Texture } from 'three/webgpu';
import type { AssetCache } from './AssetCache';
import { imageLoader, lightFormatOf } from './imageLoader';
import { applyTextureBaseline } from './importSettings';

/** A texture of an image, and what keeps the image decoded while it is drawn. */
export interface TextureHold extends Disposable {
  /**
   * The holder's own, configured as it likes — colour space and the UV
   * transform live on the `Texture`, so two materials tiling one image
   * differently need two — over the one decoded image. Disposing the hold
   * disposes it, then gives the image back.
   */
  readonly texture: Texture;
  /** Whether its pixels are there. Until then nothing of it is sent to the GPU. */
  readonly landed: boolean;
  /** Settles once they are, or once the image cannot be read. */
  readonly ready: Promise<void>;
}

/**
 * A texture of an image of the project, configured and owned by the holder.
 *
 * Whole at once when the image is already there, so that a mesh duplicated
 * beside its original is never drawn a frame without it. Else empty, and given
 * the pixels when they land: a material is built in one call, and cannot wait.
 *
 * @returns `null` when the project does not know the asset, or not as an image.
 */
export function holdTexture(cache: AssetCache, assetId: AssetId): TextureHold | null {
  const url = cache.resolver.url(assetId);
  const settings = cache.resolver.settings(assetId);
  if (url === null || settings?.kind !== 'texture') return null;

  const image = cache.hold(imageLoader, assetId);
  const there = image.landed;
  // Of its class from the start: three picks how it sends a texture by it.
  const texture = lightFormatOf(url, settings) === null ? new Texture() : new DataTexture();
  applyTextureBaseline(texture, settings);
  if (there !== null) takePixels(texture, there);

  let held = true;
  let landed = there !== null;
  return {
    texture,
    get landed() {
      return landed;
    },
    ready: landed
      ? Promise.resolve()
      : image.value.then((master) => {
          // Given back meanwhile: a texture already disposed must never be
          // flagged for upload.
          if (!held || master === null) return;
          takePixels(texture, master);
          landed = true;
        }),
    dispose: () => {
      if (!held) return;
      held = false;
      texture.dispose();
      image.dispose();
    },
  };
}

/**
 * Gives a texture made before its image what reading the file gave: the pixels,
 * and what describes them.
 *
 * Only that. Half-float data read under a new texture's own defaults, 8-bit
 * unsigned and nearest-filtered, is not a subtle error: it is confetti, and it
 * is what a Radiance sky looked like. Colour space, wrapping, mapping and the UV
 * transform are the holder's, set since its hold: a material says colour or data
 * per slot, and its tiling. Put back to the asset's here, a map read as linear or
 * sRGB depending on whether its image landed before or after its material was
 * built: the edit view one way, Play's start and a build the other.
 */
function takePixels(texture: Texture, master: Texture): void {
  texture.source = master.source;
  texture.mipmaps = master.mipmaps;
  texture.type = master.type;
  texture.format = master.format;
  texture.internalFormat = master.internalFormat;
  texture.minFilter = master.minFilter;
  texture.magFilter = master.magFilter;
  texture.anisotropy = master.anisotropy;
  texture.generateMipmaps = master.generateMipmaps;
  texture.flipY = master.flipY;
  texture.unpackAlignment = master.unpackAlignment;
  // Never `needsUpdate`, nor a clone, which sets it: it says the image changed
  // too, and three would send it again to the copy every texture of it shares —
  // each image of a scene at every Play.
  texture.version++;
}
