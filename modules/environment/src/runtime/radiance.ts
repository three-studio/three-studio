import type { Disposable } from '@three-studio/core';
import type { ProceduralSky } from '@three-studio/environment/core';
import type { ImageLight, SystemContext } from '@three-studio/runtime';
import {
  Color,
  CubeUVReflectionMapping,
  HalfFloatType,
  PMREMGenerator,
  RenderTarget,
  Scene,
  type Renderer,
  type Source,
  type Texture,
} from 'three/webgpu';
import { ImageDome, ProceduralDome } from './dome';

/*
 * The light that what surrounds a scene casts on it, captured: six faces and
 * their blurs in one texture, which three lights a material by as it is.
 *
 * Ours rather than the one three makes of an image it is given, whose faces are
 * a quarter as wide as the image: 200 MB for one of 4,096 pixels, in each world.
 */

/** What casts a light. */
export interface LightSource {
  /** What its light is the same as: what is written of it, or the image it is of. */
  readonly key: string | Source<unknown>;
  /** Pixels a side of a face. */
  readonly face: number;
  /** Has `capture` see it, alone in a scene and around its origin. */
  readonly show: (capture: (scene: Scene) => void) => void;
}

/** A light on the GPU, one for all that cast the same. */
interface Capture {
  readonly target: RenderTarget;
  readonly face: number;
  key: LightSource['key'];
  holders: number;
  /** What it is still to be captured from. Its one holder's: another may outlive what draws it. */
  late: LightSource | null;
  /** When it last was, as the page tells time. */
  at: number;
}

/**
 * Milliseconds from one capture to the next of what goes on changing, under a
 * slider or a script: each takes 15 to 18 with the GPU.
 */
const INTERVAL = 250;

/** The captures of a renderer, for every world it draws: the edit view and Play light their scene by one. */
export class Captures {
  private readonly all: Capture[] = [];

  constructor(private readonly renderer: Renderer) {}

  /** What the holder of `held` lights by from now on, for `source`. */
  hold(source: LightSource, held: Capture | null): Capture {
    const { key, face } = source;
    const same = this.all.find((capture) => capture.key === key);
    // Into the same texture where nobody else is lit by it: three builds every material again for another.
    if (same === undefined && held?.holders === 1 && held.face === face) return Object.assign(held, { key, late: source });

    if (same?.late) this.capture(same, same.late);
    const capture = same ?? { target: targetOf(face), face, key, holders: 0, late: source, at: -INTERVAL };
    if (same === undefined) this.all.push(capture);
    capture.holders += 1;
    if (held !== null) this.release(held);
    return capture;
  }

  release(held: Capture): void {
    held.holders -= 1;
    if (held.holders > 0) return;
    this.all.splice(this.all.indexOf(held), 1);
    held.target.dispose();
  }

  /** Captures what is to be, as often as it may: once a frame, before the draw. */
  refresh(): void {
    for (let i = 0; i < this.all.length; i += 1) {
      const capture = this.all[i];
      if (capture?.late && performance.now() - capture.at >= INTERVAL) this.capture(capture, capture.late);
    }
  }

  private capture(into: Capture, source: LightSource): void {
    // Made each time: kept, it would hold 9.4 MB for the 5 ms it takes.
    const generator = new PMREMGenerator(this.renderer);
    source.show((scene) => generator.fromScene(scene, 0, 0.1, 100, { size: into.face, renderTarget: into.target }));
    generator.dispose();
    into.late = null;
    into.at = performance.now();
  }
}

/** As three's generator makes its own, less the depth buffer that nothing reads. */
function targetOf(face: number): RenderTarget {
  const target = new RenderTarget(3 * Math.max(face, 112), 4 * face, { type: HalfFloatType, depthBuffer: false });
  target.texture.mapping = CubeUVReflectionMapping;
  return target;
}

const CAPTURES = new WeakMap<Renderer, Captures>();

export function capturesOf(renderer: Renderer): Captures {
  const captures = CAPTURES.get(renderer) ?? new Captures(renderer);
  CAPTURES.set(renderer, captures);
  return captures;
}

/** The light that one sky or one image casts, whatever it becomes: held from the first time it is asked for. */
export class Radiance implements Disposable {
  private readonly captures: Captures | null;
  private held: Capture | null = null;

  constructor(private readonly ctx: SystemContext) {
    this.captures = ctx.renderer === null ? null : capturesOf(ctx.renderer);
  }

  /** `source`'s, captured before the next draw or, when it changes too often, soon after. */
  of(source: LightSource): Texture | null {
    if (this.captures === null) return null;
    const held = this.held?.key === source.key ? this.held : this.captures.hold(source, this.held);
    this.held = held;
    return held.target.texture;
  }

  /** The same, as what it lights is turned. */
  cast(source: LightSource, rotation: number): ImageLight | null {
    const image = this.of(source);
    return image && { image, rotation };
  }

  /** Lets go of it, once the frame in flight is over, which may still be lit by it. Asked again, it holds one again. */
  dispose(): void {
    const { captures, held } = this;
    this.held = null;
    if (captures !== null && held !== null) this.ctx.arena.retire({ dispose: () => captures.release(held) });
  }
}

/** Pixels a side: 6.3 MB, and only a chrome ball tells more from it. */
const FACE = 256;

/** A colour's: the same all around, in the smallest there is. */
export function colourLight(color: string): LightSource {
  return {
    key: color,
    face: 16,
    show: (capture) => capture(Object.assign(new Scene(), { background: new Color(color) })),
  };
}

/** An image's. One that is not drawn too leaves the GPU once captured. */
export function imageLight(image: Texture, drawn: boolean): LightSource {
  return {
    key: image.source,
    face: FACE,
    show: (capture) => {
      const dome = new ImageDome();
      dome.show(image);
      capture(new Scene().add(dome.mesh));
      dome.dispose();
      if (!drawn) image.dispose();
    },
  };
}

/** The analytic sky's, drawn for it by a dome of its own: the one that is seen stays where its camera is. */
export class ProceduralLight implements Disposable {
  private readonly dome = new ProceduralDome();
  private readonly stage = new Scene().add(this.dome.mesh);

  /**
   * Of its clouds standing still, and of no sun disc: a few very bright pixels,
   * which the blurs would turn into a ring across the whole sky.
   */
  of(sky: ProceduralSky): LightSource {
    // Nor of its intensity, which is that of the sky as seen.
    const still = { ...sky, intensity: 1, sunDisc: false, cloudSpeed: 0 };
    return {
      key: JSON.stringify(still),
      face: FACE,
      show: (capture) => {
        this.dome.show(still);
        capture(this.stage);
      },
    };
  }

  dispose(): void {
    this.dome.dispose();
  }
}
