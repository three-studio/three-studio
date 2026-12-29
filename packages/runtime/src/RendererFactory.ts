import {
  renderingAntialias,
  renderingExposure,
  renderingForceWebGL,
  renderingMaxPixelRatio,
  renderingShadows,
  type SettingsValues,
} from '@three-studio/core';
import { ACESFilmicToneMapping, PCFSoftShadowMap, WebGPURenderer } from 'three/webgpu';

export type RendererBackend = 'webgpu' | 'webgl';

export interface RendererHandle {
  renderer: WebGPURenderer;
  backend: RendererBackend;
}

/**
 * How many renderers this document currently holds.
 *
 * Two `WebGPURenderer`s drawing inside the same animation frame make **both** of
 * them destroy and rebuild their output render target on every frame: three
 * bumps the target texture's version each tick, `Textures.updateTexture` sees the
 * change and calls `destroyTexture`, and the command buffer already encoded for
 * that frame is submitted against the texture that just went away. It reports as
 * hundreds of `Destroyed texture … used in a submit` per second, on both
 * renderers at once, and it costs a texture allocation per renderer per frame.
 *
 * A page normally has one. The editor grows a second while the import dialog is
 * previewing a model, which is the whole reason this count exists: the viewport
 * consults it and stands down for as long as it is not alone. A *window* each —
 * the launcher — is not affected, since they are separate documents.
 *
 * Counted here because this is the one place a renderer is made. `dispose` is
 * wrapped rather than left to callers, so a renderer that goes away decrements
 * whether or not anyone remembered to say so.
 */
let live = 0;

/** Whether something other than the caller is also rendering into this document. */
export function rendererCount(): number {
  return live;
}

export interface CreateRendererOptions {
  canvas?: HTMLCanvasElement;
  antialias?: boolean;
  /**
   * Escape hatch. `WebGPURenderer` falls back to a WebGL2 backend on its own
   * when WebGPU is unavailable, but forcing it is the fastest way to tell
   * whether a rendering bug belongs to the backend or to our own code.
   */
  forceWebGL?: boolean;
  /**
   * Cap on `devicePixelRatio`. The single cheapest performance knob on a
   * retina display: 1 rather than 2 is a quarter of the pixels.
   */
  maxPixelRatio?: number;
  shadows?: boolean;
  /** `toneMappingExposure`. */
  exposure?: number;
}

/**
 * A renderer's options as the project's settings say them: what the edit view
 * and the player both make theirs with, so the two cannot read them apart.
 */
export function rendererOptionsOf(settings: SettingsValues): CreateRendererOptions {
  return {
    forceWebGL: settings.get(renderingForceWebGL),
    antialias: settings.get(renderingAntialias),
    maxPixelRatio: settings.get(renderingMaxPixelRatio),
    shadows: settings.get(renderingShadows),
    exposure: settings.get(renderingExposure),
  };
}

/**
 * Single place where a renderer is constructed, for the editor viewport, the
 * play-mode session and the exported web build alike.
 *
 * `renderer.init()` is awaited because acquiring the WebGPU device is async:
 * calling `render()` before it resolves silently draws nothing.
 */
export async function createRenderer({
  canvas,
  antialias = true,
  forceWebGL = false,
  maxPixelRatio = 2,
  shadows = true,
  exposure = 1,
}: CreateRendererOptions = {}): Promise<RendererHandle> {
  const renderer = new WebGPURenderer({ canvas, antialias, forceWebGL });
  await renderer.init();

  live += 1;
  const dispose = renderer.dispose.bind(renderer);
  let disposed = false;
  renderer.dispose = () => {
    // Guarded: `dispose()` is safe to call twice, and a second call must not
    // take the count below the renderers that are actually still drawing.
    if (disposed) return;
    disposed = true;
    live -= 1;
    dispose();
  };

  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, maxPixelRatio));
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;

  // `Backend` is abstract; only the WebGPU implementation carries this flag.
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;

  return { renderer, backend: isWebGPU ? 'webgpu' : 'webgl' };
}
