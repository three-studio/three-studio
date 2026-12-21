import { AssetImporter } from '../AssetImporter';
import { textureKind, type TextureSettings } from '../../kinds';
import { fixedId } from '../../../ids';

/** Formats whose extension already says they store light rather than pixels. */
const HDR_EXTENSIONS: ReadonlySet<string> = new Set(['hdr', 'exr']);

/**
 * Images, whether they end up on a surface or in the sky.
 *
 * `hdr` and `exr` are here for environment maps rather than for surfaces; both
 * decode through their own loader. `ktx2` is listed so the file is tracked, but
 * it needs a transcoder the bundle does not carry yet.
 */
export class TextureImporter extends AssetImporter<TextureSettings> {
  readonly id = fixedId('importer', 'texture');
  protected readonly definition = textureKind;
  readonly directory = 'textures';
  readonly extensions = ['png', 'jpg', 'jpeg', 'webp', 'ktx2', 'hdr', 'exr'];

  override defaultSettings(fileName: string): TextureSettings {
    const extension = fileName.toLowerCase().split('.').pop();
    // As much as a name can say. `ultrahdr` is never reached from here — it
    // needs the file, and `sniffTextureEncoding` in the main process is what
    // upgrades this before the sidecar is written.
    return { ...textureKind.create(), encoding: HDR_EXTENSIONS.has(extension ?? '') ? 'hdr' : 'sdr' };
  }
}
