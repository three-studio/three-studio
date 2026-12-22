import { crc32 } from 'node:zlib';
import { assertDefined } from '@three-studio/core';
import sharp, { type Sharp } from 'sharp';
import { describe, expect, it } from 'vitest';
import { imageFormatOf, imageSize, processTexture, scaledSize } from '../src/images/textureProcessing';

/*
 * The cap on how large an image is allowed to be, and the questions that
 * decide it: its size, its format, and whether there is anything to do at all.
 *
 * On images made here and copies read back, so that what is checked is a file a
 * browser would draw and not what an encoder was asked for.
 */

/** What `flat` is made of, at half its alpha. */
const COLOUR: readonly number[] = [200, 120, 40, 128];

/** An image of one colour. */
const flat = (width: number, height: number, alpha = 1): Sharp =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 120, b: 40, alpha } } });

describe('the size to reduce to', () => {
  it('caps the longest side and keeps the shape', () => {
    // Unity's rule. Squaring everything to the cap instead would turn a trim
    // sheet into a stretched square.
    expect(scaledSize(8192, 8192, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(scaledSize(4096, 512, 2048)).toEqual({ width: 2048, height: 256 });
    expect(scaledSize(512, 4096, 2048)).toEqual({ width: 256, height: 2048 });
  });

  it('says nothing for an image that already fits, which is most of them', () => {
    // `null` is "serve the source", not "something failed". Copying every
    // small image for nothing would double the project on disk.
    expect(scaledSize(1024, 1024, 2048)).toBeNull();
    expect(scaledSize(2048, 2048, 2048)).toBeNull();
  });

  it('never rounds a side away entirely', () => {
    // A 16384x3 strip: three pixels scaled by 1/8 rounds to zero, and an image
    // of no height is not an image.
    expect(scaledSize(16384, 3, 2048)).toEqual({ width: 2048, height: 1 });
  });

  it('refuses to divide by a size of nothing', () => {
    expect(scaledSize(0, 0, 2048)).toBeNull();
    expect(scaledSize(4096, 4096, 0)).toBeNull();
  });
});

describe('the format to write back', () => {
  it('recognises the two that are written back as they were read', () => {
    expect(imageFormatOf('bark.PNG')).toBe('png');
    expect(imageFormatOf('bark.jpeg')).toBe('jpeg');
    expect(imageFormatOf('image/jpeg')).toBe('jpeg');
  });

  it('leaves alone what it would damage or does not write', () => {
    // An HDR stores light rather than pixels, so re-encoding it as either of
    // those destroys what it is for; a KTX2 is already compressed for a GPU.
    expect(imageFormatOf('sky.hdr')).toBeNull();
    expect(imageFormatOf('sky.exr')).toBeNull();
    expect(imageFormatOf('bark.ktx2')).toBeNull();
    expect(imageFormatOf('bark.webp')).toBeNull();
  });
});

describe('the size of an image', () => {
  it('is its header’s, and none for a file that is no image', async () => {
    expect(await imageSize(await flat(300, 20).png().toBuffer())).toEqual({ width: 300, height: 20 });
    expect(await imageSize(await flat(300, 20).jpeg().toBuffer())).toEqual({ width: 300, height: 20 });
    expect(await imageSize(Buffer.from('not an image'))).toBeNull();
    expect(await imageSize('/nowhere/at/all.png')).toBeNull();
  });

  it('is read past the number of pixels sharp refuses by default', async () => {
    // A small PNG whose header is made to say 20 000 by 20 000: the size and
    // the check that ends its chunk, and none of the pixels.
    const png = await flat(16, 16).png().toBuffer();
    png.writeUInt32BE(20_000, 16);
    png.writeUInt32BE(20_000, 20);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    expect(await imageSize(png)).toEqual({ width: 20_000, height: 20_000 });
  });
});

describe('processing an image', () => {
  it('scales an oversized one and writes it back in its own format', async () => {
    for (const format of ['png', 'jpeg'] as const) {
      const copy = assertDefined(await processTexture(await flat(4096, 1024).toFormat(format).toBuffer(), format, 1024), 'a copy');
      expect(await imageSize(copy)).toEqual({ width: 1024, height: 256 });
      expect((await sharp(copy).metadata()).format).toBe(format);
    }
  });

  it('keeps a PNG’s alpha', async () => {
    const copy = assertDefined(await processTexture(await flat(256, 256, 0.5).png().toBuffer(), 'png', 64), 'a copy');
    const { channels } = await sharp(copy).stats();
    // Within one level: a colour is scaled by its alpha and back.
    expect(channels.map((channel, index) => Math.abs(channel.mean - (COLOUR[index] ?? 0)) <= 1)).toEqual([true, true, true, true]);
  });

  it('turns a photograph the way its camera held it, since the copy no longer says', async () => {
    // Orientation 6: stored on its side, shown a quarter turn clockwise — the
    // red half, on the left of the file, at the top of the picture.
    const red = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const stored = await sharp({ create: { width: 256, height: 128, channels: 3, background: '#0000ff' } })
      .composite([{ input: red, left: 0, top: 0 }])
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(await imageSize(stored)).toEqual({ width: 128, height: 256 });

    const copy = assertDefined(await processTexture(stored, 'jpeg', 64), 'a copy');
    expect(await imageSize(copy)).toEqual({ width: 32, height: 64 });
    expect((await sharp(copy).metadata()).orientation).toBeUndefined();
    // Written before it is measured: `stats` reads what sharp was given, not
    // what it was asked to do with it.
    const top = await sharp(await sharp(copy).extract({ left: 0, top: 0, width: 32, height: 16 }).toBuffer()).stats();
    expect(top.dominant.r).toBeGreaterThan(top.dominant.b);
  });

  it('scales a photograph cut short, as a browser draws it', async () => {
    const whole = await flat(1024, 1024).jpeg().toBuffer();
    const copy = assertDefined(await processTexture(whole.subarray(0, whole.length - 400), 'jpeg', 64), 'a copy');
    expect(await imageSize(copy)).toEqual({ width: 64, height: 64 });
  });

  it('does not touch an image already under the cap', async () => {
    expect(await processTexture(await flat(1024, 1024).jpeg().toBuffer(), 'jpeg', 2048)).toBeNull();
  });

  it('gives up quietly on bytes that do not decode', async () => {
    // An import that fails because one image was awkward is far worse than a
    // texture that stays large.
    expect(await processTexture(Buffer.from('not an image'), 'png', 2048)).toBeNull();
  });
});
