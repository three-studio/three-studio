import { assertDefined, fixedId, textureKind, type AssetId, type TextureSettings } from '@three-studio/core';
import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetCache } from '../src/assets/AssetCache';
import { holdTexture } from '../src/assets/holdTexture';
import { lightFormatOf } from '../src/assets/imageLoader';
import { applyTextureSettings } from '../src/assets/importSettings';
import { filesOf, openExr, serveFile, serveSkies, stubImages } from './assetFixtures';
import { sampledRegistries } from './registries';

/*
 * An image, which is the project's, and each holder's texture of it, which is
 * its own: the pixels are decoded once and freed by the cache, the colour space
 * and the tiling are whatever the holder makes them. What a browser decodes goes
 * through a stand-in for it; what stores light, through three's own readers.
 */

const registries = sampledRegistries();

const BRICKS = fixedId('asset', 'bricks');
const NOON = fixedId('asset', 'noon');
const DUSK = fixedId('asset', 'dusk');
const DAWN = fixedId('asset', 'dawn');
const HORN = fixedId('asset', 'horn');

const URLS: ReadonlyMap<AssetId, string> = new Map([
  [BRICKS, 'studio-asset://project/bricks.png'],
  [NOON, 'studio-asset://project/noon.hdr'],
  [DUSK, 'studio-asset://project/dusk.hdr'],
  [DAWN, 'studio-asset://project/dawn.exr'],
  [HORN, 'studio-asset://project/horn.signal'],
]);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A cache over those files that keeps nothing idle, each with the settings its import gave it, or these. */
function images(own: ReadonlyMap<AssetId, TextureSettings> = new Map()): AssetCache {
  const files = filesOf(registries, (id) => URLS.get(id) ?? null);
  return new AssetCache(registries, {
    resolver: { ...files, settings: (id) => own.get(id) ?? files.settings?.(id) ?? null },
    idleBudgetBytes: 0,
  });
}

const held = (cache: AssetCache, assetId: AssetId) => assertDefined(holdTexture(cache, assetId), 'a hold');

/** Everything a landing leads to. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a texture of an image', () => {
  it('is each holder’s own over one image, decoded once', async () => {
    const loads = stubImages();
    const cache = images();
    const [first, second] = [held(cache, BRICKS), held(cache, BRICKS)];
    await Promise.all([first.ready, second.ready]);

    expect(loads).toHaveLength(1);
    // Tiling and colour space live on the texture, so two materials need two …
    expect(first.texture).not.toBe(second.texture);
    // … over one decoded image.
    expect(first.texture.source).toBe(second.texture.source);
  });

  it('is whole at once when its image is already there', async () => {
    stubImages();
    const cache = images();
    const first = held(cache, BRICKS);
    expect(first.landed).toBe(false);
    await first.ready;
    expect(first.landed).toBe(true);

    // What a mesh duplicated beside its original asks: never drawn a frame without it.
    const second = held(cache, BRICKS);
    expect(second.landed).toBe(true);
    expect(second.texture.version).toBeGreaterThan(0);
  });

  it('keeps what its holder made of it before the image came, and takes what the file says of its pixels', async () => {
    serveSkies();
    const cache = images();
    const early = held(cache, NOON);
    early.texture.mapping = EquirectangularReflectionMapping;
    early.texture.colorSpace = LinearSRGBColorSpace;
    early.texture.wrapS = RepeatWrapping;
    early.texture.repeat.set(2, 3);
    // Its class from the start: three picks how it sends a texture by it.
    expect(early.texture).toBeInstanceOf(DataTexture);
    await early.ready;

    expect(early.texture).toMatchObject({
      mapping: EquirectangularReflectionMapping,
      colorSpace: LinearSRGBColorSpace,
      wrapS: RepeatWrapping,
      repeat: { x: 2, y: 3 },
      type: HalfFloatType,
      magFilter: LinearFilter,
      flipY: true,
      image: { width: 2, height: 1 },
    });
    // As one that came after the image does.
    const late = held(cache, NOON).texture;
    for (const field of ['source', 'type', 'format', 'minFilter', 'magFilter', 'generateMipmaps', 'flipY'] as const) {
      expect(early.texture[field]).toBe(late[field]);
    }
  });


  it('is never flagged for upload once given back, though its image lands after', async () => {
    const loads = stubImages({ manual: true });
    const cache = images();
    const [gone, kept] = [held(cache, BRICKS), held(cache, BRICKS)];
    // Made before the image exists: nothing to send yet.
    expect(gone.texture.version).toBe(0);

    gone.dispose();
    assertDefined(loads[0], 'the load').land();
    await settled();

    expect(gone.texture.version).toBe(0);
    expect(kept.texture.version).toBeGreaterThan(0);
  });

  it('lets its image go with the last of them, freed at the next frame', async () => {
    const loads = stubImages();
    const cache = images();
    const [first, second] = [held(cache, BRICKS), held(cache, BRICKS)];
    await first.ready;
    let freed = 0;
    assertDefined(loads[0], 'the load').texture.addEventListener('dispose', () => void (freed += 1));

    first.dispose();
    expect(cache.stats).toMatchObject({ entries: 1, held: 1 });
    second.dispose();
    expect(cache.stats.entries).toBe(0);
    expect(freed).toBe(0);
    cache.beginFrame();
    expect(freed).toBe(1);
  });

  it('is none for a file the project does not have, or one that is no image', () => {
    expect(holdTexture(images(), fixedId('asset', 'gone'))).toBeNull();
    expect(holdTexture(images(), HORN)).toBeNull();
  });
});

describe('a texture, as it was imported', () => {
  const settings = (over: Partial<Omit<TextureSettings, 'kind'>> = {}): TextureSettings => ({ ...textureKind.create(), ...over });

  it('carries the colour space, wrapping and filtering the author chose', () => {
    const texture = new Texture();
    const before = texture.version;
    applyTextureSettings(texture, settings({ colorSpace: 'linear', wrap: 'clamp', anisotropy: 8 }));

    expect(texture.colorSpace).toBe(LinearSRGBColorSpace);
    expect(texture.wrapS).toBe(ClampToEdgeWrapping);
    expect(texture.wrapT).toBe(ClampToEdgeWrapping);
    expect(texture.anisotropy).toBe(8);
    // `needsUpdate` is write-only in three; the version is what it moves, and
    // what actually queues the re-upload these changes need.
    expect(texture.version).toBeGreaterThan(before);
  });

  it('turns mipmaps and flipping off when they were turned off', () => {
    const texture = new Texture();
    applyTextureSettings(texture, settings({ flipY: false, generateMipmaps: false }));

    expect(texture.flipY).toBe(false);
    expect(texture.generateMipmaps).toBe(false);
  });

  it('reads sRGB and repeat as the defaults they are', () => {
    const texture = new Texture();
    applyTextureSettings(texture, settings());
    expect(texture.colorSpace).toBe(SRGBColorSpace);
    expect(texture.wrapS).toBe(RepeatWrapping);
  });
});

describe('an image that stores light', () => {
  it('is known by its name, or by its settings when its name is a photograph’s', () => {
    const photo = textureKind.create();
    const formatOf = (name: string, settings = photo) => lightFormatOf(`studio-asset://project/${name}`, settings);

    expect(formatOf('sky.hdr?v=2')).toBe('hdr');
    expect(formatOf('sky.EXR')).toBe('exr');
    expect(formatOf('sky.jpg')).toBeNull();
    expect(formatOf('sky.jpg', { ...photo, encoding: 'ultrahdr' })).toBe('ultrahdr');
  });

  it('has its reader asked for at the first file of its format, and again only if it did not come', async () => {
    let asked = 0;
    vi.doMock('three/addons/loaders/HDRLoader.js', (importOriginal: () => Promise<object>) => {
      asked += 1;
      if (asked === 1) throw new Error('offline');
      return importOriginal();
    });
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubImages();
    serveSkies();
    const cache = images();
    // What a browser decodes needs none.
    await held(cache, BRICKS).ready;
    expect(asked).toBe(0);

    // It does not come: the image is said and forgotten, and nothing of it is drawn …
    const missed = held(cache, NOON);
    await missed.ready;
    expect([missed.landed, missed.texture.version]).toEqual([false, 0]);
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[assets] could not load noon']);
    expect(cache.stats).toMatchObject({ entries: 1, held: 1 });

    // … until the next hold, which asks for both again. Every other image is read by the one that came.
    for (const assetId of [NOON, DUSK]) {
      const hold = held(cache, assetId);
      await hold.ready;
      expect(hold.landed).toBe(true);
    }
    expect(asked).toBe(2);
  });

  // Three's reader of OpenEXR gives the bottom row first, and every other the top one: flipped like theirs, each sky of
  // that format was drawn with its ground above.
  it('stands upright whichever row its reader gives first, and is turned over with Flip Y off', async () => {
    const radiance = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 1\n');
    const files = new Map([
      [NOON, Buffer.concat([radiance, Buffer.from([255, 255, 255, 130, 255, 255, 255, 128])])],
      [DAWN, openExr([4, 1])],
    ]);
    /** Its light from the top down, as a sky or a surface shows it. */
    const shown = ({ image, flipY }: DataTexture): number[] => {
      const { data, width, height } = image;
      const rows = Array.from({ length: height }, (_, row) => DataUtils.fromHalfFloat(data?.[row * width * 4] ?? 0));
      return flipY ? rows : rows.reverse();
    };

    for (const [assetId, file] of files) {
      serveFile(file);
      for (const flipY of [true, false]) {
        const { texture, ready } = held(images(new Map([[assetId, { ...textureKind.create(), encoding: 'hdr', flipY }]])), assetId);
        await ready;
        if (!(texture instanceof DataTexture)) throw new Error('no light');
        expect(shown(texture)).toEqual(flipY ? [4, 1] : [1, 4]);
      }
    }
  });

  // One was waited for without end, and a scene waits for each image it names: three's reader of Ultra HDR threw this
  // from a promise nobody held.
  it('is said, and waited for no longer, when its picture is one no browser decodes', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serveFile(Buffer.from('not a picture'));
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('The source image could not be decoded.')));
    const cache = images(new Map([[BRICKS, { ...textureKind.create(), encoding: 'ultrahdr' }]]));
    const hold = held(cache, BRICKS);
    await hold.ready;

    expect(hold.landed).toBe(false);
    expect(said.mock.calls.map(([line]) => line)).toEqual(['[assets] could not load bricks']);
    expect(cache.stats.entries).toBe(0);
  });
});
