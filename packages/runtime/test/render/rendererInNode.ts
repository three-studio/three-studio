import { WebGPURenderer, type Texture, type WebGPURendererParameters } from 'three/webgpu';
import { vi } from 'vitest';

/**
 * A renderer never initialised, which is all a host holds until it draws: its
 * constructor makes a canvas, and Node has no document, so one is stood in for
 * the call and taken back.
 */
export function rendererInNode(parameters?: WebGPURendererParameters): WebGPURenderer {
  const { document } = globalThis;
  Reflect.set(globalThis, 'document', { createElementNS: () => ({ setAttribute() {}, style: {} }) });
  try {
    return new WebGPURenderer(parameters);
  } finally {
    if (document === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Reflect.set(globalThis, 'document', document);
  }
}

/** One texture on the GPU. */
export interface GpuCopy {
  readonly width: number;
  readonly height: number;
  readonly levels: number;
}

/**
 * three's renderer and its own backend, started, over a GPU that only counts:
 * a draw goes through three whole, its shaders written, and nothing is sent.
 *
 * Globals are stubbed for it, which the test puts back (`vi.unstubAllGlobals`).
 */
export async function countingRenderer(parameters?: WebGPURendererParameters) {
  const renderer = rendererInNode(parameters);
  const { backend } = renderer;
  const own = (name: string, ...given: readonly unknown[]): unknown => {
    const method: unknown = Reflect.get(backend, name);
    if (typeof method !== 'function') throw new Error(`three's backend has no \`${name}\` any more`);
    return Reflect.apply(method, backend, given);
  };
  const copies = new Set<GpuCopy>();
  /** The copy a texture shows, or nothing. */
  const shown = (texture: Texture): GpuCopy | undefined => {
    const data: unknown = own('get', texture);
    return typeof data === 'object' && data !== null ? [...copies].find((copy) => copy === Reflect.get(data, 'copy')) : undefined;
  };
  /** What was asked of the GPU: the copies made, the images sent, those given their smaller levels; and the copies it holds. */
  const gpu = { made: 0, sent: 0, mipped: 0, copies, shown };
  const does = {
    init: () => Promise.resolve(),
    getClearColor: () => ({ r: 0, g: 0, b: 0, a: 1 }),
    createTexture: (texture: Texture, { width, height, levels }: GpuCopy) => {
      gpu.made += 1;
      const copy: GpuCopy = { width, height, levels };
      copies.add(copy);
      own('set', texture, { copy });
    },
    updateTexture: () => void (gpu.sent += 1),
    generateMipmaps: () => void (gpu.mipped += 1),
    destroyTexture: (texture: Texture, isDefault = false) => {
      const copy = shown(texture);
      if (copy !== undefined) copies.delete(copy);
      else if (!isDefault) throw new Error('A copy freed twice, or while another texture shows it');
      own('delete', texture);
    },
  };

  // What a backend knows of each object, which textures share a copy, and the shaders it writes stay three's.
  const kept = new Set(['constructor', 'createNodeBuilder', 'getTextureCacheKey', 'get', 'set', 'has', 'delete']);
  for (let at = Reflect.getPrototypeOf(backend); at !== null && at !== Object.prototype; at = Reflect.getPrototypeOf(at)) {
    for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(at))) {
      if (typeof value === 'function' && !kept.has(name)) Reflect.set(backend, name, () => undefined);
    }
  }
  for (const [name, stand] of Object.entries(does)) Reflect.set(backend, name, stand);

  // three asks for frames as it starts and between two shaders, and what an image is.
  vi.stubGlobal('self', { requestAnimationFrame: () => 0 });
  vi.stubGlobal('requestAnimationFrame', (next: () => void) => setTimeout(next));
  vi.stubGlobal('ImageBitmap', class {});
  await renderer.init();
  return { renderer, gpu };
}
