import { DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, type DataTexture } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readUltraHdr } from '../src/assets/readUltraHdr';
import { serveFile } from './assetFixtures';

/*
 * An Ultra HDR image, from the bytes of its file to its light. The files are made here: their segments are written as a
 * camera's or a converter's are, and their pixels plain, where a JPEG has them coded, for a stand-in of what decodes and
 * draws a picture in a browser.
 */

type Pixel = readonly [red: number, green: number, blue: number];

const WHITE: Pixel = [255, 255, 255];
const BLACK: Pixel = [0, 0, 0];
const grey = (level: number): Pixel => [level, level, level];

function segment(marker: number, name = '', body: Uint8Array = Buffer.alloc(0)): Buffer {
  const length = 2 + name.length + body.length;
  return Buffer.concat([Buffer.from([0xff, marker, length >> 8, length & 0xff]), Buffer.from(name, 'latin1'), body]);
}

/** A JPEG of so many pixels across: its segments, then its pixels row by row. */
function jpeg(width: number, pixels: readonly Pixel[], ...segments: readonly Buffer[]): Buffer {
  const pixelData = Buffer.from([width, pixels.length / width, ...pixels.flat(), 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, segment(0xda), pixelData]);
}

/** A camera's EXIF, as far as it is looked at here: how the picture is turned, 3 for upside down, and a thumbnail. */
const exif = (orientation: number): Buffer =>
  segment(0xe1, 'Exif\0\0', Buffer.from([orientation, 0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xda, 0, 9]));

/** The metadata of a gain map in XMP: its properties, each an attribute or an element. */
const xmp = (attributes: string, ...elements: readonly string[]): Buffer =>
  segment(
    0xe1,
    'http://ns.adobe.com/xap/1.0/\0',
    Buffer.from(
      `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/"
        hdrgm:Version="1.0" ${attributes}>${elements.join('\n')}</rdf:Description></rdf:RDF></x:xmpmeta>`,
    ),
  );

const list = (property: string, ...values: readonly number[]): string =>
  `<hdrgm:${property}>
    <rdf:Seq>${values.map((value) => `<rdf:li>${value}</rdf:li>`).join('\n')}</rdf:Seq>
  </hdrgm:${property}>`;

interface Iso {
  readonly version?: number;
  readonly headrooms?: readonly [photograph: number, whole: number];
  /** Whether its fractions share one denominator. */
  readonly shared?: boolean;
}

/** The same in ISO 21496-1: of one channel or three, the gains of 0 and 255, the gamma, and both offsets. */
function iso(channels: readonly (readonly number[])[], { version = 0, headrooms = [0, 3], shared = false }: Iso = {}): Buffer {
  const fractions = [...headrooms, ...channels.flat()].flatMap((value) => (shared ? [value * 64] : [value * 64, 64]));
  const words = shared ? [64, ...fractions] : fractions;
  const body = Buffer.alloc(5 + words.length * 4);
  body.writeUInt16BE(version, 0);
  body.writeUInt8((channels.length === 3 ? 0x80 : 0) | (shared ? 0x08 : 0), 4);
  words.forEach((word, at) => body.writeInt32BE(word, 5 + at * 4));
  return segment(0xe2, 'urn:iso:std:iso:ts:21496:-1\0', body);
}

/** A colour profile: a browser takes a picture's colours through it, and here turns each level into another. */
const profile = segment(0xe2, 'ICC_PROFILE\0');

/** What the photograph of a file in ISO 21496-1 says itself: the versions, and nothing more. */
const isoVersions = segment(0xe2, 'urn:iso:std:iso:ts:21496:-1\0', Buffer.alloc(4));

/** A picture the stand-in browser has decoded. */
class Decoded {
  open = true;

  constructor(
    readonly width: number,
    readonly height: number,
    private readonly pixels: Uint8Array,
    private readonly upsideDown: boolean,
  ) {}

  at(x: number, y: number): Uint8Array {
    const place = y * this.width + x;
    const from = 3 * (this.upsideDown ? this.width * this.height - 1 - place : place);
    return this.pixels.subarray(from, from + 3);
  }

  close(): void {
    this.open = false;
  }
}

class Canvas {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  getContext(): object {
    const { width, height } = this;
    const shown = new Uint8ClampedArray(width * height * 4);
    return {
      drawImage: (picture: Decoded, left: number, top: number, across: number, down: number) => {
        for (let y = 0; y < height; y += 1) {
          const row = Math.floor(((y - top + 0.5) * picture.height) / down);
          for (let x = 0; x < width && row < picture.height; x += 1) {
            const column = Math.floor(((x - left + 0.5) * picture.width) / across);
            shown.set([...picture.at(column, row), 255], (y * width + x) * 4);
          }
        }
      },
      getImageData: (_left: number, _top: number, across: number, down: number) => ({ data: shown.slice(0, across * down * 4) }),
    };
  }
}

describe('an Ultra HDR image', () => {
  let decoded: Decoded[] = [];

  beforeEach(() => {
    decoded = [];
    vi.stubGlobal('OffscreenCanvas', Canvas);
    vi.stubGlobal('createImageBitmap', async (file: Blob, options?: ImageBitmapOptions) => {
      const bytes = Buffer.from(await file.arrayBuffer());
      const scan = bytes.indexOf(segment(0xda));
      if (scan === -1) throw new Error('The source image could not be decoded.');
      const said = bytes.subarray(0, scan);
      const [width = 0, height = 0] = bytes.subarray(scan + 4);
      const profiled = said.includes('ICC_PROFILE') && options?.colorSpaceConversion !== 'none';
      const pixels = bytes.subarray(scan + 6).map((level) => (profiled ? 255 - level : level));
      // The first EXIF it meets is the one a browser turns a picture by.
      const turned = said.indexOf('Exif\0\0');
      const picture = new Decoded(width, height, pixels, turned !== -1 && said[turned + 6] === 3);
      decoded.push(picture);
      return picture;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const read = (...file: readonly Buffer[]): Promise<DataTexture> => {
    serveFile(Buffer.concat(file));
    return readUltraHdr('studio-asset://project/sky.jpg');
  };

  /** The light of each of its pixels, to what a half float keeps of it. */
  const lightOf = ({ image }: DataTexture): number[][] => {
    const values = Array.from(image.data ?? [], (half) => DataUtils.fromHalfFloat(half));
    return Array.from({ length: values.length / 4 }, (_, pixel) => values.slice(pixel * 4, pixel * 4 + 4));
  };

  const lit = (red: number, green = red, blue = red): unknown[] => [red, green, blue, 1].map((light) => expect.closeTo(light, 2));

  it('is its photograph in linear light, each pixel brighter by the stops its gain map says', async () => {
    const sky = await read(
      jpeg(3, [WHITE, grey(188), BLACK]),
      jpeg(3, [WHITE, BLACK, WHITE], xmp('hdrgm:GainMapMax="2" hdrgm:HDRCapacityMax="2"')),
    );

    // Four times brighter where the map is white. A sixty-fourth is what the format adds to both lights unless it says otherwise.
    expect(lightOf(sky)).toEqual([lit(4 + 3 / 64), lit(0.503), lit(3 / 64)]);
    expect(sky.image).toMatchObject({ width: 3, height: 1 });
    expect(sky).toMatchObject({ type: HalfFloatType, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, flipY: true });
    // Each takes four bytes per pixel until it is given back.
    expect(decoded.map(({ open }) => open)).toEqual([false, false]);
  });

  const channels = [
    [-1, 1, 0.5, 0.25, 0.5],
    [0, 2, 1, 0, 0],
    [1, 3, 1, 0, 0],
  ];
  const lists = xmp(
    'hdrgm:HDRCapacityMax="3"',
    list('GainMapMin', -1, 0, 1),
    list('GainMapMax', 1, 2, 3),
    list('Gamma', 0.5, 1, 1),
    list('OffsetSDR', 0.25, 0, 0),
    list('OffsetHDR', 0.5, 0, 0),
  );
  it.each([
    ['in XMP', [], [lists]],
    ['in ISO 21496-1', [isoVersions], [iso(channels)]],
    ['in ISO 21496-1, over one denominator', [isoVersions], [iso(channels, { shared: true })]],
    ['in both, of which the standard’s is read', [isoVersions], [xmp('hdrgm:GainMapMax="9" hdrgm:HDRCapacityMax="9"'), iso(channels)]],
  ])('has a gain for each of its channels, said %s', async (_, ofPhotograph, ofMap) => {
    const sky = await read(jpeg(1, [WHITE, WHITE, WHITE], ...ofPhotograph), jpeg(1, [WHITE, BLACK, grey(51)], ...ofMap));

    // Red has offsets, a quarter then a half, and a gamma: a fifth of the way up its map is a twenty-fifth of the way
    // between its gains.
    expect(lightOf(sky)).toEqual([
      lit(1.25 * 2 - 0.5, 4, 8),
      lit(1.25 * 0.5 - 0.5, 1, 2),
      lit(1.25 * 2 ** -0.92 - 0.5, 2 ** 0.4, 2 ** 1.4),
    ]);
  });

  it('is read in what a camera writes: its EXIF, a thumbnail and more XMP before, a profile on the map, a video after', async () => {
    const photograph = jpeg(1, [WHITE], exif(1), xmp(''), segment(0xe1, 'http://ns.adobe.com/xmp/extension/\0'));
    const gains = xmp('hdrgm:GainMapMax="1" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0"');
    const sky = await read(photograph, jpeg(1, [WHITE], profile, gains), Buffer.from('ftypmp42'));

    expect(lightOf(sky)).toEqual([lit(2)]);
  });

  it('has no light below black, nor above what a half float holds', async () => {
    const sky = await read(jpeg(1, [BLACK, WHITE]), jpeg(1, [BLACK, WHITE], xmp("hdrgm:GainMapMin='-1' hdrgm:GainMapMax='20'")));

    expect(lightOf(sky)).toEqual([lit(0), lit(65504)]);
  });

  it('has its gain map turned as its photograph is', async () => {
    const gains = xmp('hdrgm:GainMapMax="1" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0"');
    const sky = await read(jpeg(1, [WHITE, BLACK], exif(3)), jpeg(1, [WHITE, BLACK], exif(1), gains));

    expect(lightOf(sky)).toEqual([lit(0), lit(2)]);
  });

  it('has its gain map stretched over it, however tall it is, and whatever cropping left of the map’s proportions', async () => {
    const rows = Array.from({ length: 201 }, (_, row) => grey(row));
    const gains = xmp('hdrgm:GainMapMax="1" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0"');
    const sky = lightOf(await read(jpeg(1, rows), jpeg(1, [BLACK, WHITE], gains)));
    const plain = lightOf(await read(jpeg(1, rows), jpeg(1, [BLACK], gains)));

    expect(sky).toHaveLength(201);
    expect(plain[200]).toEqual(lit(0.578));
    expect(sky.map(([red = 0], row) => red / (plain[row]?.[0] ?? 0)).slice(1)).toEqual(
      rows.slice(1).map((_, row) => expect.closeTo(row + 1 < 100 ? 1 : 2, 2)),
    );
  });

  it.each([
    ['it has none left', []],
    ['its photograph is the brighter of the two', [iso([[0, 2, 1, 0, 0]], { headrooms: [2, 1] })]],
    ['it is written as a later version of the standard says', [iso([[0, 2, 1, 0, 0]], { version: 1 })]],
    ['a number it needs is not one', [xmp('hdrgm:GainMapMax="" hdrgm:HDRCapacityMax="2"')]],
  ])('is its photograph alone, and said to be, when no gain map can be applied to it: %s', async (_, ofMap) => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sky = await read(jpeg(2, [WHITE, grey(188)], xmp('')), ...ofMap.map((segments) => jpeg(2, [WHITE, WHITE], segments)));

    expect(lightOf(sky)).toEqual([lit(1), lit(0.503)]);
    expect(said.mock.calls.map(([line]) => line)).toEqual([expect.stringContaining('studio-asset://project/sky.jpg')]);
  });

  it('is refused when its file is not there, or no browser decodes it', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404, statusText: 'Not Found' }));
    await expect(readUltraHdr('studio-asset://project/sky.jpg')).rejects.toThrow('404');

    await expect(read(Buffer.from('not a picture'))).rejects.toThrow('could not be decoded');
  });
});
