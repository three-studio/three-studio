import type { Disposable } from '@three-studio/core';
import { pass } from 'three/tsl';
import {
  Light,
  LinearSRGBColorSpace,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  RenderPipeline,
  RenderTarget,
  Scene,
  type Camera,
  type Node,
  type PassNode,
  type WebGPURenderer,
} from 'three/webgpu';
import type { LoadedScene } from '../world/scenes';
import { surround, type Surroundings } from '../world/slots';
import type { World } from '../world/World';

/** What drawing a frame in layers needs of a renderer: `WebGPURenderer` is one, and a test's recorder too. */
export interface LayerRenderer {
  autoClear: boolean;
  render(scene: Object3D, camera: Camera): unknown;
}

/**
 * One frame, back to front: `scene` through `camera`, then `overlay`, if any,
 * through the same camera onto that image.
 *
 * `render()` and **not** `renderAsync()`. The two look interchangeable — the
 * async one is `await this.init(); this.render(...)` and nothing else — but the
 * await defers the render past the end of the animation frame callback, and a
 * WebGPU render that submits outside the frame it was started in submits
 * against textures that frame has already invalidated. It cost hundreds of
 * `Destroyed texture … used in a submit` per second back when the import
 * preview had a renderer of its own to make the mistake on. `render()` has one
 * precondition, an initialised backend, and `createRenderer` awaits it.
 */
export function drawLayers(renderer: LayerRenderer, scene: Scene, camera: Camera, overlay: Scene | null): void {
  renderer.render(scene, camera);
  if (overlay === null) return;
  // Uncleared, so it lands on the image rather than in place of it: three draws
  // both into its tone-mapping target and copies that out whole.
  const { autoClear } = renderer;
  renderer.autoClear = false;
  try {
    renderer.render(overlay, camera);
  } finally {
    renderer.autoClear = autoClear;
  }
}

/** How far a compile sees, and from how far, in metres: past all that a scene holds, so that none is measured. */
const SIGHT = 1e6;

/**
 * Builds ahead what drawing `scene` — built, hidden — takes once it is up: its
 * geometry and textures uploaded, its shaders written, and the programs and GPU
 * pipelines made of them, its shadows' included. A scene built behind the
 * loading scene used to pay them all in its first frame, 650 ms for S6's.
 *
 * three takes again what it built only for what is lit, surrounded and seen in
 * the same way, so the scene is compiled on a stage of its own:
 *
 * - With what will surround it (`around`), not what surrounds the one on the
 *   screen: under a light, a fog of another kind, it was built for nothing.
 * - With its own lights and no other's: one of a scene on the screen, listed
 *   there, would have its shadows drawn from the stage, and shown.
 * - Through a camera of the kind of `view`: three writes the way an orthographic
 *   one looks into the shader, and draws with it through any other (three
 *   0.185.1, mended in r187), its highlights and its reflections wrong.
 * - Stage and camera made for the call: three keeps its render lists by them, and
 *   nothing outlives the scene through these.
 *
 * The scene stays where it hangs, and is shown only as three lists it and as its
 * shadows are drawn, each in one go: no frame drawn meanwhile shows it.
 *
 * Left to its first frame: what is drawn again in its reflections, and what its
 * lights and those of the scenes beside it make of each other.
 */
export async function compileHidden(renderer: WebGPURenderer, scene: LoadedScene, around: Surroundings, view: Camera): Promise<void> {
  const { root } = scene;
  const stage = new Scene();
  surround(stage, around);
  // Listed and not added, which would take them out of the world that draws meanwhile, and which has just placed them.
  stage.matrixWorldAutoUpdate = false;
  stage.children.push(root);
  if (around.background instanceof Object3D) stage.children.push(around.background);
  const camera = overlooking(view);

  await shown(root, () => renderer.compileAsync(stage, camera));
  if (!scene.unloaded && root.children.some(castsShadow)) shown(root, () => drawShadows(renderer, stage, camera));
}

/** What `draw` answers with `root` shown, which it is for no longer than that. */
function shown<T>(root: Object3D, draw: () => T): T {
  const { visible } = root;
  root.visible = true;
  try {
    return draw();
  } finally {
    root.visible = visible;
  }
}

/** A camera of the kind of `view` that sees all of a scene: three compiles nothing of what its camera does not see. */
function overlooking(view: Camera): Camera {
  const camera =
    view instanceof OrthographicCamera
      ? new OrthographicCamera(-SIGHT, SIGHT, SIGHT, -SIGHT, 0, 2 * SIGHT)
      : new PerspectiveCamera(90, 1, 1, 2 * SIGHT);
  camera.position.z = SIGHT;
  return camera;
}

/** Whether a light that casts shadows is shown in `object`, itself included. */
function castsShadow(object: Object3D): boolean {
  return object.visible && ((object instanceof Light && object.castShadow) || object.children.some(castsShadow));
}

/**
 * Has three draw the shadows of `stage`, and so build what their pass draws
 * with, which no compile reaches: it draws them all before the first mesh one
 * falls on. So that mesh is drawn, where nobody sees it, and nothing after it.
 */
function drawShadows(renderer: WebGPURenderer, stage: Scene, camera: Camera): void {
  // Of the format and the colour space three draws a view in, for which the mesh is compiled already: a pipeline is kept by both.
  const target = new RenderTarget(4, 4, {
    type: renderer.getOutputBufferType(),
    colorSpace: LinearSRGBColorSpace,
    samples: renderer.samples,
  });
  let drawn = false;
  renderer.setRenderTarget(target);
  // Not called for what a shadow is drawn from, which three draws by a function of its own.
  renderer.setRenderObjectFunction((object, ...rest) => {
    if (drawn || !object.receiveShadow) return;
    drawn = true;
    renderer.renderObject(object, ...rest);
  });
  try {
    renderer.render(stage, camera);
  } finally {
    renderer.setRenderObjectFunction(null);
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

/** One effect of the post-processing stack: the image so far in, the image after it out; `scene` is the 3D pass. */
export type PostEffect = (image: Node<'vec4'>, scene: PassNode) => Node<'vec4'>;

/** The stack's image: each effect, in order, over the one before it, starting from the 3D pass. */
export function composeStack(effects: readonly PostEffect[], scene: PassNode): Node<'vec4'> {
  return effects.reduce<Node<'vec4'>>((image, effect) => effect(image, scene), scene);
}

/** The stack, built for one scene and one camera. */
interface Stack {
  readonly scene: Scene;
  readonly camera: Camera;
  readonly pass: PassNode;
  readonly pipeline: RenderPipeline;
}

export interface RenderHostOptions {
  readonly renderer: WebGPURenderer;
  /**
   * In order over the 3D pass. None — the editor's views and the player
   * today — and the pass is drawn by `renderer.render` as before: a pipeline
   * adds a full-screen quad to every frame, which a stack with nothing on it
   * would pay for nothing.
   */
  readonly effects?: readonly PostEffect[];
}

/**
 * Draws one view's frames: the editor's edit view, its game and its import
 * preview, the player. One per view on the window's one renderer, because a
 * second `WebGPURenderer` drawing in the same animation frame destroys and
 * rebuilds the first one's output target every frame.
 *
 * Back to front: the 3D pass, the overlay scene, then the shown world's screen
 * layers, stacked over the canvas in one container of the stage. A pointer
 * goes to the frontmost element under it that takes pointers — a layer's
 * interactive part — and otherwise to the canvas, where the game's `Input`
 * listens: the stacking order is the routing order, with no capture and no
 * `stopPropagation`, since no layer is an ancestor of the canvas.
 *
 * A host has no size: the app sizes the renderer (`resizeRenderer`) and, in
 * the editor, sets the view's viewport before the draw.
 */
export class RenderHost implements Disposable {
  readonly renderer: WebGPURenderer;
  private readonly effects: readonly PostEffect[];
  private overlayScene: Scene | null = null;
  /** Built at the first draw with an effect, and again when the scene or the camera changes. */
  private stack: Stack | null = null;
  private stage: HTMLElement | null = null;
  private shown: World | null = null;
  /** Holds the shown world's layers, after the canvas in the stage; made when a world is first shown. */
  private layers: HTMLElement | null = null;

  constructor(options: RenderHostOptions) {
    this.renderer = options.renderer;
    this.effects = options.effects ?? [];
  }

  /** Drawn over the image through the frame's camera, depth kept: what the editor lays over a running game. */
  get overlay(): Scene | null {
    return this.overlayScene;
  }

  /**
   * Refused while the stack holds an effect: three's `render()` after a
   * pipeline's draws into the frame-buffer target and its own opaque output
   * quad, so the overlay would replace the stack's image rather than land on
   * it. The first host that needs both blends the overlay as a second pass over
   * the stack's output.
   */
  set overlay(scene: Scene | null) {
    if (scene !== null && this.effects.length > 0) {
      throw new Error('A render host with a post effect cannot draw an overlay scene: three would draw it in place of the image.');
    }
    this.overlayScene = scene;
  }

  /** Where screen layers stack: the element holding this view's canvas. */
  setStage(stage: HTMLElement | null): void {
    if (stage === this.stage) return;
    this.stage = stage;
    this.layers?.remove();
    if (stage !== null && this.layers !== null) stage.appendChild(this.layers);
  }

  /** Lays `world`'s screen layers over the canvas, and follows them as they change; `null` takes them off. */
  show(world: World | null): void {
    if (this.shown !== null) this.shown.screen.onChange = null;
    this.shown = world;
    if (world !== null) world.screen.onChange = () => this.restackLayers();
    this.restackLayers();
  }

  /**
   * Builds ahead what drawing `scene`, built and hidden in the shown world, takes
   * once it is up (`compileHidden`): in the active one's place with `active`,
   * else beside it.
   */
  async compile(scene: LoadedScene, active: boolean): Promise<void> {
    const world = this.shown;
    if (world === null) return;
    const around = world.slots.drawnIn(scene, active);
    const view = world.cameras.drawnIn(scene.root, active ? (world.activeScene?.root ?? null) : null);
    // After what surrounds it was asked for: a light is captured here, as its batches are formed and all of it placed.
    world.prepareDraw();
    await compileHidden(this.renderer, scene, around, view);
  }

  /**
   * Draws a world, through its own camera unless given another: the edit view,
   * a game. The one way to, since a world's matrices are walked for the draw
   * (`World.prepareDraw`) and by no pass of three's: drawn through `draw`, it
   * would stand where it last was.
   */
  drawWorld(world: World, camera: Camera = world.cameras.active): void {
    world.prepareDraw();
    this.draw(world.scene, camera);
  }

  /** Draws a scene of the host's own, which three walks at each pass: a preview, the launcher's. */
  draw(scene: Scene, camera: Camera): void {
    if (this.effects.length === 0) {
      drawLayers(this.renderer, scene, camera, this.overlayScene);
      return;
    }
    const stack = this.stack !== null && this.stack.scene === scene && this.stack.camera === camera ? this.stack : this.restack(scene, camera);
    stack.pipeline.render();
  }

  dispose(): void {
    this.overlayScene = null;
    this.dropStack();
    this.show(null);
    this.layers?.remove();
    this.layers = null;
    this.stage = null;
  }

  /**
   * At events only: a world shown or taken off, a layer added or gone. The
   * container's z-index is the one the sticks had, under the device page's
   * stats at 20.
   */
  private restackLayers(): void {
    const all = this.shown?.screen.all ?? [];
    if (this.layers === null) {
      if (all.length === 0) return;
      this.layers = document.createElement('div');
      Object.assign(this.layers.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '10' });
      this.stage?.appendChild(this.layers);
    }
    for (const layer of all) Object.assign(layer.element.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    this.layers.replaceChildren(...all.map((layer) => layer.element));
  }

  /**
   * `outputColorTransform` stays on, so tone mapping and exposure are applied
   * once, in the pipeline's output quad, as `renderer.render` applies them.
   */
  private restack(scene: Scene, camera: Camera): Stack {
    this.dropStack();
    const scenePass = pass(scene, camera);
    const pipeline = new RenderPipeline(this.renderer);
    pipeline.outputNode = composeStack(this.effects, scenePass);
    this.stack = { scene, camera, pass: scenePass, pipeline };
    return this.stack;
  }

  private dropStack(): void {
    this.stack?.pipeline.dispose();
    this.stack?.pass.dispose();
    this.stack = null;
  }
}
