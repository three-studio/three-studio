import type { TextureSettings } from '@three-studio/core';
import {
  ClampToEdgeWrapping,
  LinearSRGBColorSpace,
  MirroredRepeatWrapping,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  type Wrapping,
} from 'three/webgpu';

const WRAPPING: Record<TextureSettings['wrap'], Wrapping> = {
  clamp: ClampToEdgeWrapping,
  repeat: RepeatWrapping,
  mirror: MirroredRepeatWrapping,
};

/**
 * What of an asset's import settings every use of it starts from, and may say
 * otherwise: a material sets the colour space per slot, because whether a map is
 * colour or data is a property of what it is plugged into rather than of the
 * file — the same image can legitimately be a base colour on one mesh and a mask
 * on another.
 */
export function applyTextureBaseline(texture: Texture, settings: TextureSettings): void {
  texture.colorSpace = settings.colorSpace === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
  texture.wrapS = WRAPPING[settings.wrap];
  texture.wrapT = WRAPPING[settings.wrap];
}

/**
 * Applies a texture asset's import settings to the image read from it, once.
 * Mipmaps, `flipY` and anisotropy have no per-use answer, so this is the only
 * place they are decided.
 *
 * *Flip Y* on is a picture that stands upright, and what that takes is its
 * reader's to say, in the `flipY` it gives: most hand over the top row first,
 * three's reader of OpenEXR the bottom one. Written over what that one said,
 * the setting drew every EXR upside down, a sky with its ground above.
 */
export function applyTextureSettings(texture: Texture, settings: TextureSettings): void {
  applyTextureBaseline(texture, settings);
  texture.flipY = settings.flipY === texture.flipY;
  texture.generateMipmaps = settings.generateMipmaps;
  texture.anisotropy = settings.anisotropy;
  texture.needsUpdate = true;
}
