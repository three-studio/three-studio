import type { Infer, Schema } from '../../fieldSchema';
import { defineAssetKind } from '../kindDefinition';

/** Images, whether they end up on a surface or in the sky. */
export const textureSettings = {
  /** Base-colour maps are sRGB; normal, roughness and metalness maps are not. */
  colorSpace: {
    type: 'enum',
    label: 'Colour space',
    // Most imports are base-colour maps; a normal map is retagged by hand.
    default: 'srgb',
    options: [
      { value: 'srgb', label: 'sRGB (colour)' },
      { value: 'linear', label: 'Linear (data)' },
    ],
  },
  wrap: {
    type: 'enum',
    label: 'Wrap',
    default: 'repeat',
    options: [
      { value: 'repeat', label: 'Repeat' },
      { value: 'clamp', label: 'Clamp' },
      { value: 'mirror', label: 'Mirror' },
    ],
  },
  flipY: { type: 'boolean', label: 'Flip Y', default: true },
  /**
   * The longest side this texture is allowed to reach, in pixels.
   *
   * Unity's "Max Size", and it exists for the same reason: a source image is
   * whatever the author was given, and an 8192-square photograph is 268 MB of
   * RGBA on the GPU for a prop nobody walks up to. The import writes a scaled
   * copy beside the source and everything loads that; the source is never
   * touched, so raising this and re-importing gets the detail back.
   *
   * 2048 is Unity's default for the same setting, and the same trade: a wall or
   * a floor at arm's length wants more, and everything else does not notice.
   */
  maxSize: { type: 'number', label: 'Max size', default: 2048, min: 64, max: 16384, step: 64 },
  generateMipmaps: { type: 'boolean', label: 'Generate mipmaps', default: true },
  /**
   * Sharpness at grazing angles, in samples. 1 is off; ground and wall textures
   * are where it shows, and where its cost is worth paying. Pointless without
   * mipmaps — it is a choice about how they are sampled — so its row goes away
   * rather than sitting there inert.
   */
  anisotropy: {
    type: 'number',
    label: 'Anisotropy',
    default: 1,
    min: 1,
    max: 16,
    step: 1,
    shownWhen: { field: 'generateMipmaps', equals: true },
  },
  /**
   * How the file stores light, which the extension can only half answer.
   *
   * `sdr` is an ordinary photograph or painted map. `hdr` is Radiance or
   * OpenEXR, which the extension does say. `ultrahdr` is the one that needs this
   * field at all: an Ultra HDR image **is a `.jpg`**, a base picture plus a
   * gainmap, and nothing but its metadata tells it from a holiday snap. Sniffed
   * from the bytes when the sidecar is written — so no loader ever fetches a
   * file twice to find out what it is — and never drawn: it is no choice.
   *
   * It is the format worth having for a web build: a 2K sky is eight megabytes
   * as Radiance and about one as Ultra HDR, which for a game that has to
   * download before it starts is the difference between shipping the sky and not.
   */
  encoding: {
    type: 'enum',
    label: 'Encoding',
    default: 'sdr',
    options: [
      { value: 'sdr', label: 'SDR' },
      { value: 'hdr', label: 'HDR' },
      { value: 'ultrahdr', label: 'Ultra HDR' },
    ],
    shown: false,
    fromFile: true,
  },
} as const satisfies Schema;

export type TextureSettings = { readonly kind: 'texture' } & Infer<typeof textureSettings>;
export type TextureEncoding = TextureSettings['encoding'];

declare module '../kind' {
  interface AssetKinds {
    texture: TextureSettings;
  }
}

export const textureKind = defineAssetKind({
  id: 'texture',
  version: 1,
  label: 'Texture',
  plural: 'Textures',
  order: 20,
  settings: textureSettings,
});
