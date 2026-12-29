import { assertDefined, fixedId } from '@three-studio/core';
import { MirroredRepeatWrapping, Source, SRGBColorSpace, Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetCache } from '../src/assets/AssetCache';
import { holdTexture } from '../src/assets/holdTexture';
import { filesOf, serveSkies } from './assetFixtures';
import { sampledRegistries } from './registries';
import { rendererInNode } from './render/rendererInNode';

/**
 * three 0.185 sends an image to the GPU for each texture made of it, and a
 * project makes many: a material, a sprite, a cookie, a sky each hold their own,
 * for its tiling and its colour space, in the edit view and again in Play: ten
 * materials over one image of 2048 pixels a side took 224 MB where 22 do. From
 * r189 on, the textures of one image share its copy, as they always did with
 * `WebGLRenderer`; `patches/three+0.185.1.patch` does so already.
 *
 * Asked of the installed build: what breaks is the patch silently not being
 * applied, after an install without the `postinstall` or a version that moves
 * the lines.
 */
describe.each([
  ['WebGPU', false],
  ['WebGL', true],
])('the textures patch, on %s', (_name, forceWebGL) => {
  /** three's renderer and its own backend, over a GPU that only counts: the images sent to it, and the copies it holds. */
  async function counting() {
    const renderer = rendererInNode({ forceWebGL });
    const { backend } = renderer;
    const own = (name: string, ...given: readonly unknown[]): unknown => {
      const method: unknown = Reflect.get(backend, name);
      if (typeof method !== 'function') throw new Error(`three's backend has no \`${name}\` any more`);
      return Reflect.apply(method, backend, given);
    };
    /** The copy a texture shows, or nothing. */
    const shown = (texture: Texture): unknown => {
      const data: unknown = own('get', texture);
      return typeof data === 'object' && data !== null ? Reflect.get(data, 'copy') : undefined;
    };
    const copies = new Set<unknown>();
    const gpu = { made: 0, sent: 0, mipped: 0, copies, shown };
    const does = {
      init: () => Promise.resolve(),
      createDefaultTexture: () => undefined,
      createTexture: (texture: Texture) => {
        const copy = { number: (gpu.made += 1) };
        copies.add(copy);
        own('set', texture, { copy });
      },
      updateTexture: () => void (gpu.sent += 1),
      generateMipmaps: () => void (gpu.mipped += 1),
      destroyTexture: (texture: Texture, isDefault = false) => {
        if (!isDefault && !copies.delete(shown(texture))) throw new Error('A copy freed twice, or while another texture shows it');
        own('delete', texture);
      },
    };
    for (const [name, stand] of Object.entries(does)) Reflect.set(backend, name, stand);
    // three asks for frames as it starts.
    vi.stubGlobal('self', { requestAnimationFrame: () => 0 });
    await renderer.init();
    return { renderer, gpu, draw: (...textures: readonly Texture[]) => textures.forEach((texture) => renderer.initTexture(texture)) };
  }

  /** A texture of an image of 4 pixels by 2, which its clones share. */
  function picture(): Texture {
    const texture = new Texture({ width: 4, height: 2 });
    texture.needsUpdate = true;
    return texture;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends an image once for the textures that show it, each tiled its own way', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const [second, third] = [first.clone(), first.clone()];
    second.repeat.set(2, 2);
    third.offset.set(0.5, 0);
    draw(first, second, third);

    expect(gpu).toMatchObject({ made: 1, sent: 1, mipped: 1 });
    expect(gpu.shown(third)).toBe(gpu.shown(first));
  });

  it('keeps a copy more for one that reads its pixels otherwise', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const [colour, turned] = [first.clone(), first.clone()];
    colour.colorSpace = SRGBColorSpace;
    turned.flipY = !first.flipY;
    draw(first, colour, turned);

    expect(gpu).toMatchObject({ made: 3, sent: 3 });
  });

  it('keeps one more for another wrap on WebGL alone, whose copies hold how they are sampled', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const mirrored = first.clone();
    mirrored.wrapS = MirroredRepeatWrapping;
    draw(first, mirrored);

    expect(gpu.made).toBe(forceWebGL ? 2 : 1);
  });

  it('frees a copy with the last texture that shows it, and makes another for one drawn again', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const second = first.clone();
    draw(first, second);

    first.dispose();
    expect(gpu.copies.size).toBe(1);
    second.dispose();
    expect(gpu.copies.size).toBe(0);

    draw(first);
    expect(gpu).toMatchObject({ made: 2, sent: 2 });
  });

  it('gives another copy to a texture that comes to read its image otherwise, and leaves the rest theirs', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const second = first.clone();
    draw(first, second);
    const shared = gpu.shown(first);

    second.colorSpace = SRGBColorSpace;
    second.needsUpdate = true;
    draw(first, second);
    expect(gpu.shown(first)).toBe(shared);
    expect(gpu.shown(second)).not.toBe(shared);

    first.colorSpace = SRGBColorSpace;
    first.needsUpdate = true;
    draw(first);
    expect(gpu.shown(first)).toBe(gpu.shown(second));
    expect(gpu.copies.size).toBe(1);
  });

  it('sends an image written again once, for every texture that shows it', async () => {
    const { gpu, draw } = await counting();
    const first = picture();
    const second = first.clone();
    draw(first, second);

    second.needsUpdate = true;
    draw(first, second);
    expect(gpu).toMatchObject({ made: 1, sent: 2 });
  });

  it('lets the image go that a texture no longer shows', async () => {
    const { gpu, draw } = await counting();
    const texture = picture();
    draw(texture);

    texture.source = new Source({ width: 4, height: 2 });
    texture.needsUpdate = true;
    draw(texture);
    expect(gpu).toMatchObject({ made: 2, sent: 2 });
    expect(gpu.copies.size).toBe(1);
  });

  it('counts the memory of an image once, one it was drawn without at first included', async () => {
    const { renderer, draw } = await counting();
    const { memory } = renderer.info;
    const early = new Texture();
    draw(early);
    const first = picture();
    early.source = first.source;
    early.needsUpdate = true;
    draw(first, early);
    expect(memory).toMatchObject({ textures: 1, texturesSize: Math.round(4 * 2 * 4 * 1.333) });

    first.dispose();
    expect(memory.textures).toBe(1);
    early.dispose();
    expect(memory).toMatchObject({ textures: 0, texturesSize: 0 });
  });

  it('sends nothing for a holder that comes once the image is drawn, as those of Play do', async () => {
    serveSkies();
    const { gpu, draw } = await counting();
    const registries = sampledRegistries();
    const cache = new AssetCache(registries, {
      resolver: filesOf(registries, () => 'studio-asset://project/sky.hdr'),
      idleBudgetBytes: 0,
    });
    const hold = () => assertDefined(holdTexture(cache, fixedId('asset', 'sky')), 'a hold');
    const edited = [hold(), hold()];
    await Promise.all(edited.map((each) => each.ready));
    draw(...edited.map((each) => each.texture));
    const played = hold();
    draw(played.texture);
    expect(gpu).toMatchObject({ made: 1, sent: 1 });

    for (const each of edited) each.dispose();
    expect(gpu.copies.size).toBe(1);
    played.dispose();
    expect(gpu.copies.size).toBe(0);
  });
});
