import { open, readFile } from 'node:fs/promises';
import type { TextureEncoding } from '@three-studio/core';
import { imageFormatOf, processTexture, scaledSize } from '../images/textureProcessing';
import type { AssetKindBackend } from './kindBackend';

/** A texture: how its file stores light, and the copy at its Max size. */
export const textureBackend: AssetKindBackend = {
  id: 'texture',

  async settle(file, settings) {
    if (settings.kind !== 'texture') return settings;
    const encoding = await sniffEncoding(file);
    return encoding === null ? settings : { ...settings, encoding };
  },

  copy: {
    /**
     * Asked for only when the image is larger than its cap: under it, nothing is
     * looked for in the cache and nothing is left there.
     *
     * An Ultra HDR image has none, whatever its size. It is a photograph and a
     * map of what the photograph lost; encoding it again keeps the photograph
     * alone, and the loader its encoding names then refuses the file.
     */
    async variant(source, settings) {
      if (settings.kind !== 'texture' || settings.encoding === 'ultrahdr' || imageFormatOf(source.file) === null) return null;
      const size = await source.imageSize();
      return size === null || scaledSize(size.width, size.height, settings.maxSize) === null ? null : `${settings.maxSize}`;
    },
    async make(file, settings) {
      const format = imageFormatOf(file);
      if (settings.kind !== 'texture' || format === null) return null;
      return processTexture(await readFile(file), format, settings.maxSize);
    },
  },
};

/**
 * How many bytes of an image are read to identify it.
 *
 * JPEG puts its APP segments immediately after the start-of-image marker, so
 * everything looked for below is in the first few kilobytes of any file that
 * has it. A quarter of a megabyte is slack, not a budget.
 */
const SNIFF_BYTES = 256 * 1024;

/**
 * What says a JPEG is an Ultra HDR image and not a photograph.
 *
 * The current standard writes an ISO 21496-1 box in an APP2 segment; the format
 * as Android first shipped it writes an XMP block in APP1. `UltraHDRLoader`
 * requires one or the other and refuses the file without them, so these are
 * exactly the two questions worth asking.
 */
const ULTRAHDR_MARKERS = ['urn:iso:std:iso:ts:21496:-1', 'hdrgm:Version'];

/**
 * The encoding of an image, read from its bytes rather than from its name.
 *
 * Only JPEGs need this — every other format the editor accepts is named by its
 * extension, which its importer already read. `null` for anything it has no
 * opinion on, which keeps what the importer said.
 *
 * Read where the sidecar is written, since a read per look would be a quarter
 * of a megabyte per image each time, and one at load a second fetch of a file
 * already being downloaded.
 */
async function sniffEncoding(file: string): Promise<TextureEncoding | null> {
  if (imageFormatOf(file) !== 'jpeg') return null;

  const head = Buffer.allocUnsafe(SNIFF_BYTES);
  const handle = await open(file, 'r');
  try {
    const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
    // `latin1` because these are byte strings inside a binary file, not text: it
    // maps every byte to one character, where `utf8` would fold invalid sequences
    // into replacement characters and could swallow a marker.
    const text = head.subarray(0, bytesRead).toString('latin1');
    return ULTRAHDR_MARKERS.some((marker) => text.includes(marker)) ? 'ultrahdr' : 'sdr';
  } finally {
    await handle.close();
  }
}
