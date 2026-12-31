import { assertDefined } from '@three-studio/core';
import {
  Color,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  RGBAFormat,
  SRGBColorSpace,
} from 'three/webgpu';

/*
 * Ultra HDR: a photograph any program shows and, after it in the same file, a second JPEG, its gain map, which says how
 * much brighter than the photograph each pixel was. What to read the map with is in its segments, in XMP or, since the
 * format became a standard, in ISO 21496-1. https://developer.android.com/media/platform/hdr-image-format
 *
 * Three has a reader, `UltraHDRLoader`, good for the skies a converter makes for it. It refused each of the fourteen
 * photographs it was tried with, ten of Lightroom's and four of a phone's: it takes the EXIF a camera writes for XMP. It
 * also wants the map to have the very proportions of the photograph, which cropping rounds away, looks for the
 * standard's metadata two bytes before they start, and knows a single gain where Lightroom writes one for each channel.
 */

/** What a gain map says of one channel. */
interface Gain {
  /** How many stops brighter its darkest and its brightest value stand for, and the curve from one to the other. */
  readonly min: number;
  readonly max: number;
  readonly gamma: number;
  /** Added to the photograph's light, and to the whole light, before one was divided by the other: black has a gain too. */
  readonly sdrOffset: number;
  readonly hdrOffset: number;
}

type Gains = readonly [red: Gain, green: Gain, blue: Gain];

/** Leaves a photograph as it is, whatever is taken for its map. */
const NO_GAIN: Gain = { min: 0, max: 0, gamma: 1, sdrOffset: 0, hdrOffset: 0 };

/**
 * How many rows are worked out at a time: all at once, a sky of 4096 × 2048 takes 96 MB more while it is read, and no
 * less time.
 */
const ROWS = 64;

/** One, and the largest number, of a half float. */
const OPAQUE = 0x3c00;
const BRIGHTEST = 65504;

/**
 * An Ultra HDR image, with all the light it holds. A screen would weigh the map by how bright it can be; a scene is lit
 * by the whole of it, and its tone mapping does the rest.
 *
 * When no gain map can be applied it is its photograph alone, as the format asks, and the Console says so: a program
 * that saves a photograph again may well keep its metadata and drop its map.
 */
export async function readUltraHdr(url: string): Promise<DataTexture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const file = new Uint8Array(await response.arrayBuffer());

  const found = gainMapIn(file);
  const { start, gains } = found ?? { start: 0, gains: [NO_GAIN, NO_GAIN, NO_GAIN] };
  // The map is turned as the photograph is, and does not say so itself: a browser goes by the first EXIF it meets.
  const exif = segmentsOf(file).filter(({ text }) => text.startsWith('Exif\0\0'));
  const decode = (parts: BlobPart[], options?: ImageBitmapOptions) =>
    createImageBitmap(new Blob(parts, { type: 'image/jpeg' }), options);
  const [photograph, map] = await Promise.all([
    // The rest of the file with it: a decoder stops where the picture ends.
    decode([file]),
    // Its values are gains, which no colour profile may change.
    decode([file.subarray(start, start + 2), ...exif.map(({ bytes }) => bytes), file.subarray(start + 2)], {
      colorSpaceConversion: 'none',
    }),
  ]);
  if (found === null) {
    console.warn(`[assets] ${url} has no gain map that can be applied: it is drawn as its photograph, with nothing brighter than white.`);
  }

  const { width, height } = photograph;
  const light = new Uint16Array(width * height * 4);
  const [red, green, blue] = [lightsOf(gains[0]), lightsOf(gains[1]), lightsOf(gains[2])];
  const canvas = new OffscreenCanvas(width, Math.min(ROWS, height));
  const context = assertDefined(canvas.getContext('2d', { willReadFrequently: true }), 'a canvas to read pictures from');
  for (let top = 0; top < height; top += ROWS) {
    // Drawn over the whole photograph, the map as well, whatever its own size: the canvas shows these rows of it.
    const rowsOf = (picture: ImageBitmap): Uint8ClampedArray => {
      context.drawImage(picture, 0, -top, width, height);
      return context.getImageData(0, 0, width, Math.min(ROWS, height - top)).data;
    };
    const levels = rowsOf(photograph);
    const values = rowsOf(map);
    const lit = (lights: Uint16Array, at: number): number => lights[(values[at] ?? 0) * 256 + (levels[at] ?? 0)] ?? 0;
    for (let from = 0, to = top * width * 4; from < levels.length; from += 4, to += 4) {
      light[to] = lit(red, from);
      light[to + 1] = lit(green, from + 1);
      light[to + 2] = lit(blue, from + 2);
      light[to + 3] = OPAQUE;
    }
  }
  photograph.close();
  map.close();

  const texture = new DataTexture(light, width, height, RGBAFormat, HalfFloatType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  // Its top row first: what stands upright once flipped, as an `<img>` does.
  texture.flipY = true;
  return texture;
}

/**
 * Every light a channel can have, as half floats: 256 levels of the photograph under each of 256 values of the map. A
 * pixel is looked up rather than worked out, five times faster over a sky of 4096 × 2048.
 */
function lightsOf({ min, max, gamma, sdrOffset, hdrOffset }: Gain): Uint16Array {
  const color = new Color();
  const levels = Array.from({ length: 256 }, (_, level) => color.setRGB(level / 255, 0, 0, SRGBColorSpace).r);
  const lights = new Uint16Array(256 * 256);
  for (let value = 0; value < 256; value += 1) {
    const gain = 2 ** MathUtils.lerp(min, max, (value / 255) ** (1 / gamma));
    levels.forEach((level, at) => {
      const light = (level + sdrOffset) * gain - hdrOffset;
      lights[value * 256 + at] = DataUtils.toHalfFloat(MathUtils.clamp(light, 0, BRIGHTEST));
    });
  }
  return lights;
}

/**
 * Where the gain map of a file starts, and what to read it with; `null` when it has none that can be applied.
 *
 * It is the first picture whose own segments say so. The index of its pictures a photograph carries (MPF) is not asked:
 * a phone's gave the photograph 307 bytes too few, and some files have none.
 */
function gainMapIn(file: Uint8Array<ArrayBuffer>): { readonly start: number; readonly gains: Gains } | null {
  for (let start = file.indexOf(0xff, 2); start !== -1; start = file.indexOf(0xff, start + 1)) {
    if (file[start + 1] !== 0xd8 || file[start + 2] !== 0xff) continue;
    const segments = segmentsOf(file.subarray(start));
    // The standard's first: a file says it in XMP too, for the programs that came before.
    const gains = [...segments.map(isoGains), ...segments.map(xmpGains)].find((said) => said !== null);
    if (gains?.every((gain) => Object.values(gain).every(Number.isFinite))) return { start, gains };
  }
  return null;
}

interface Segment {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** What it holds, one character for each byte. */
  readonly text: string;
}

/** What a JPEG says before its pixels. */
function segmentsOf(jpeg: Uint8Array<ArrayBuffer>): readonly Segment[] {
  const decoder = new TextDecoder('latin1');
  const segments: Segment[] = [];
  for (let at = 2; jpeg[at] === 0xff && jpeg[at + 1] !== 0xda; ) {
    const bytes = jpeg.subarray(at, at + 2 + (jpeg[at + 2] ?? 0) * 256 + (jpeg[at + 3] ?? 0));
    segments.push({ bytes, text: decoder.decode(bytes.subarray(4)) });
    at += bytes.length;
  }
  return segments;
}

/** The gains a segment says in ISO 21496-1, each number a fraction; `null` when it says none that brighten. */
function isoGains({ bytes, text }: Segment): Gains | null {
  const name = 'urn:iso:std:iso:ts:21496:-1\0';
  if (!text.startsWith(name)) return null;
  const view = new DataView(bytes.slice(4 + name.length).buffer);
  // The version a reader has to know, of which this is the first.
  if (view.getUint16(0) !== 0) return null;

  const flags = view.getUint8(4);
  let at = 5;
  const next = (read: 'getInt32' | 'getUint32'): number => {
    at += 4;
    return view[read](at - 4);
  };
  const shared = flags & 0x08 ? next('getUint32') : null;
  const fraction = (read: 'getInt32' | 'getUint32'): number => next(read) / (shared ?? next('getUint32'));
  // How bright a screen is that shows the photograph, then the other picture: a photograph that needs the brighter one
  // is the whole light already, and its map takes some away.
  if (fraction('getUint32') >= fraction('getUint32')) return null;

  const channel = (): Gain => ({
    min: fraction('getInt32'),
    max: fraction('getInt32'),
    gamma: fraction('getUint32'),
    sdrOffset: fraction('getInt32'),
    hdrOffset: fraction('getInt32'),
  });
  const red = channel();
  return flags & 0x80 ? [red, channel(), channel()] : [red, red, red];
}

/** The gains a segment says in XMP, each property one value or a list of three; `null` when it says none. */
function xmpGains({ text }: Segment): Gains | null {
  if (!text.startsWith('http://ns.adobe.com/xap/1.0/\0') || !text.includes('hdrgm:GainMapMax')) return null;

  const property = (name: string, channel: number, missing: number): number => {
    const written = new RegExp(`hdrgm:${name}(?:=["']([^"']*)|>(.*?)</hdrgm:${name}>)`, 's').exec(text);
    const values = (written?.[1] ?? written?.[2])?.match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    return values[channel] ?? values[0] ?? missing;
  };
  const channel = (at: number): Gain => ({
    min: property('GainMapMin', at, 0),
    // The one that has to be there.
    max: property('GainMapMax', at, Number.NaN),
    gamma: property('Gamma', at, 1),
    sdrOffset: property('OffsetSDR', at, 1 / 64),
    hdrOffset: property('OffsetHDR', at, 1 / 64),
  });
  return [channel(0), channel(1), channel(2)];
}
