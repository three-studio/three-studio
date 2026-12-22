import type { SharpOptions } from 'sharp';

/*
 * Scaled copies of images that are larger than a project has any use for.
 *
 * Every editor does this and none of them talk about it, because it is only
 * visible when it is missing: a source image is whatever the author was given,
 * and an 8192-square photograph is 268 MB of RGBA on the GPU for a prop nobody
 * walks up to. Unity, Unreal and Godot all decode once at import, clamp to a
 * Max Size, and never load the source again.
 *
 * sharp rather than Chromium's own decoder, which is already in the binary:
 * that one runs on the main's thread and nowhere but in Electron. An
 * 8192-square import held every window's calls for as long as it took to
 * decode, and a build made outside the app could not have made the same copy.
 * sharp works on threads of its own, in any Node; what it costs is a native
 * library to ship for each platform, as esbuild does.
 */

/** What is written back as it was read. Everything else is left alone. */
export type ImageFormat = 'jpeg' | 'png';

/**
 * The format to treat a file as, from its name or its media type.
 *
 * `null` is the ordinary answer for half the formats a project holds: an HDR or
 * an EXR stores light rather than pixels and re-encoding one as either of these
 * would destroy exactly what it is for, a KTX2 is already compressed for a GPU,
 * and nothing here writes a WebP. All of those are served as they came.
 */
export function imageFormatOf(nameOrType: string): ImageFormat | null {
  const lower = nameOrType.toLowerCase();
  if (lower.endsWith('.png') || lower === 'image/png') return 'png';
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower === 'image/jpeg' ||
    lower === 'image/jpg'
  ) {
    return 'jpeg';
  }
  return null;
}

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The size an image should be reduced to, or `null` when it already fits.
 *
 * The **longest** side is what is capped, and the aspect ratio is kept: this is
 * Unity's rule, and the alternative — squaring everything to `maxSize` — turns
 * a 4096x512 trim sheet into a stretched square.
 *
 * `null` means "serve the source", not "something went wrong". Most images in
 * most projects are already under the cap, and copying them for nothing would
 * double the project on disk.
 */
export function scaledSize(width: number, height: number, maxSize: number): ImageSize | null {
  const longest = Math.max(width, height);
  if (longest <= maxSize || longest === 0 || maxSize <= 0) return null;

  const factor = maxSize / longest;
  // At least one pixel on the short side: a 16384x3 strip scaled to 2048 would
  // otherwise round its height to zero, and an image of no height is not an
  // image.
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor)),
  };
}

/**
 * sharp, loaded by the first image rather than with this file: its native
 * library takes 26 ms, which every start of the app would pay — for the
 * launcher, and for a project whose sizes are known and whose copies are made.
 *
 * Throws where that library is missing, which is a broken install and not a
 * broken image: taken for one, every image of the project would be remembered
 * as having no size.
 */
async function loadSharp() {
  const { default: sharp } = await import('sharp');
  // Its cache is for a server handed the same image again and again. Here each
  // one is made once, by a process that lives as long as the app — and a cached
  // file is also an open one, which Windows will not let anyone rename or delete.
  sharp.cache(false);
  return sharp;
}

/**
 * How an image is opened: as the browser that shows its source opens it.
 *
 * Turned the way its EXIF says, and its colours taken to sRGB from the profile
 * it carries, which is sharp's default: a photograph taken upright is stored on
 * its side, and the copy keeps neither to say so. No limit on its pixels, where
 * sharp refuses a 16384-square one by default, since it is made for strangers'
 * uploads and these are the author's own. And no refusal of a file that ends
 * early or carries a stray byte, which every browser draws all the same.
 */
const AS_SHOWN: SharpOptions = { autoOrient: true, limitInputPixels: false, failOn: 'none' };

/**
 * An image's size as it is shown, from its header alone: its pixels are not
 * decoded. `null` for a file that is no image.
 */
export async function imageSize(image: string | Buffer): Promise<ImageSize | null> {
  const sharp = await loadSharp();
  try {
    const { width, height } = (await sharp(image, AS_SHOWN).metadata()).autoOrient;
    return { width, height };
  } catch {
    return null;
  }
}

/**
 * How much of the original a JPEG keeps.
 *
 * 90 rather than 100: the last ten points cost roughly twice the bytes for a
 * difference that needs the two side by side to see, and this is already a
 * scaled copy of a photograph.
 */
const JPEG_QUALITY = 90;

/**
 * A scaled copy of an image, or `null` to say the source will do.
 *
 * `null` covers two cases on purpose, because the caller does the same thing in
 * both: the image already fits, or its bytes did not decode. Serving the source
 * is right for each — the worst outcome is a texture that stays large, and an
 * asset that fails to *import* because its image was awkward is much worse than
 * that.
 */
export async function processTexture(bytes: Buffer, format: ImageFormat, maxSize: number): Promise<Buffer | null> {
  const size = await imageSize(bytes);
  const target = size === null ? null : scaledSize(size.width, size.height, maxSize);
  if (target === null) return null;

  const sharp = await loadSharp();
  // `fill`, because the target is the image's own shape already: `cover`, the
  // default, would crop the pixel a rounded side differs by.
  const scaled = sharp(bytes, AS_SHOWN).resize({ ...target, fit: 'fill' });
  try {
    // Filtered, which sharp leaves off for a PNG: a noisy surface comes out a
    // fifth lighter for it and a drawn one five times, and every build ships
    // these copies.
    return await (format === 'png'
      ? scaled.png({ adaptiveFiltering: true })
      : scaled.jpeg({ quality: JPEG_QUALITY })
    ).toBuffer();
  } catch {
    return null;
  }
}
