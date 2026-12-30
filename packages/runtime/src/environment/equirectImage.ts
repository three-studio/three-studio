import type { AssetId, Disposable } from '@three-studio/core';
import {
  DataTexture,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three/webgpu';
import { holdTexture, type TextureHold } from '../assets/holdTexture';
import type { SystemContext } from '../systems/ComponentSystem';

/**
 * The equirectangular image that a sky or a light names: the last to have
 * landed, up until the next has.
 *
 * Nothing is shown of one before its pixels are there: another colour behind the
 * scene for the time of a load is a flash, and a light captured from it is black.
 */
export class EquirectImage implements Disposable {
  private named: AssetId | null = null;
  private up: TextureHold | null = null;
  private coming: TextureHold | null = null;

  constructor(
    private readonly ctx: SystemContext,
    /** Told once an image that was waited for is up. */
    private readonly landed: () => void,
  ) {}

  get texture(): Texture | null {
    return this.up?.texture ?? null;
  }

  /** Names another. None, or one that the project does not have, shows nothing. */
  name(assetId: AssetId | null): void {
    if (assetId === this.named) return;
    this.named = assetId;
    this.load();
  }

  /** The asset cache has forgotten these, whose file or settings changed. */
  reloaded(assetIds: ReadonlySet<AssetId>): void {
    if (this.named !== null && assetIds.has(this.named)) this.load();
  }

  private load(): void {
    this.release(this.coming);
    this.coming = this.named === null ? null : holdTexture(this.ctx.assets, this.named);
    if (this.coming === null || this.coming.landed) {
      this.raise();
      return;
    }
    const { coming } = this;
    void coming.ready.then(() => {
      if (coming !== this.coming) return;
      // One that cannot be read takes nothing down, and is asked for again once its file changes.
      if (!coming.landed) return;
      this.raise();
      this.landed();
    });
  }

  /** What was coming is up, in place of what was. */
  private raise(): void {
    this.release(this.up);
    this.up = this.coming;
    this.coming = null;
    if (this.up === null) return;
    const { texture } = this.up;
    // A file that stores light holds it linear, and comes as data; a PNG or a
    // JPEG holds sRGB pixels, and renders visibly washed out unless it is said so.
    texture.colorSpace = texture instanceof DataTexture ? LinearSRGBColorSpace : SRGBColorSpace;
    // Its two edges are neighbours, and it is read from further than its pixels are wide.
    texture.wrapS = RepeatWrapping;
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
  }

  /** After the frame in flight, which may still be sampling it. */
  private release(hold: TextureHold | null): void {
    if (hold !== null) this.ctx.arena.retire(hold);
  }

  dispose(): void {
    this.release(this.coming);
    this.release(this.up);
    this.coming = null;
    this.up = null;
  }
}
