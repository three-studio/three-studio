import type { TextureSettings } from '@three-studio/core';
import { DataTexture, TextureLoader, type Texture } from 'three/webgpu';
import { defineAssetLoader } from './assetLoader';
import { extensionOf } from './AssetResolver';
import { applyTextureSettings } from './importSettings';

/**
 * The readers of the formats that store light rather than pixels, which no
 * browser decodes. Each is a chunk of its own, asked for at the first file of
 * its format: 39 kB together, where most games ship no such file.
 *
 * DRACO's and KTX2's are not here: their decoders are binaries that have to be
 * served next to the app *and* next to an exported build, which is a build
 * pipeline question rather than a loading one.
 */
const LIGHT_READERS = {
  hdr: async () => {
    const { HDRLoader } = await import('three/addons/loaders/HDRLoader.js');
    return new HDRLoader();
  },
  exr: async () => {
    const { EXRLoader } = await import('three/addons/loaders/EXRLoader.js');
    return new EXRLoader();
  },
  ultrahdr: async () => {
    const { UltraHDRLoader } = await import('three/addons/loaders/UltraHDRLoader.js');
    return new UltraHDRLoader();
  },
};

/**
 * Which format that stores light an image is in; `null` for one the browser
 * decodes.
 *
 * Its name says it for Radiance and OpenEXR, which went through an `<img>` once
 * and came back as a texture with no image — no error anywhere, just a surface
 * that never appears. Its settings say it for Ultra HDR, which *is* a JPEG: read
 * as one it decodes perfectly well and quietly loses every stop of range above
 * white, which looks like a sky that casts no light rather than like a mistake.
 */
export function lightFormatOf(url: string, { encoding }: TextureSettings): keyof typeof LIGHT_READERS | null {
  if (encoding === 'ultrahdr') return 'ultrahdr';
  const extension = extensionOf(url);
  return extension === 'hdr' || extension === 'exr' ? extension : null;
}

/**
 * An image, decoded and set as its import says: the one every holder's own
 * texture shares the pixels of. Never drawn itself.
 */
export const imageLoader = defineAssetLoader<Texture>({
  id: 'texture',
  async load({ url, settings }) {
    if (settings.kind !== 'texture') return null;
    if (extensionOf(url) === 'ktx2') {
      // Basis has to be transcoded by a WASM binary that is not in the bundle,
      // and half-supporting a format is worse than saying so: the texture would
      // simply never appear.
      console.warn(`[assets] ${url} is a KTX2 texture, which needs the Basis transcoder. Import a PNG or a JPEG instead.`);
    }
    const format = lightFormatOf(url, settings);
    const reader = format === null ? new TextureLoader() : await LIGHT_READERS[format]();
    const image = await reader.loadAsync(url);
    applyTextureSettings(image, settings);
    return image;
  },
  bytes: imageBytes,
  free: (image) => image.dispose(),
});

/**
 * About what an image holds: its data's bytes for a `DataTexture` (the formats
 * that store light), and four per pixel for what a browser decoded, a third more
 * when mipmapped.
 *
 * Read off the image structurally, since what `image` holds is the reader's
 * business: an `<img>`, an `ImageBitmap`, or nothing yet.
 */
export function imageBytes(texture: Texture): number {
  if (texture instanceof DataTexture) return texture.image.data?.byteLength ?? 0;

  const image: unknown = texture.image;
  if (typeof image !== 'object' || image === null || !('width' in image) || !('height' in image)) return 0;
  const { width, height } = image;
  if (typeof width !== 'number' || typeof height !== 'number') return 0;
  return width * height * 4 * (texture.generateMipmaps ? 4 / 3 : 1);
}
