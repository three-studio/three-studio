import { assertDefined, createEmptyScene } from '@three-studio/core';
import { pass, vec4 } from 'three/tsl';
import {
  BoxGeometry,
  CubeUVReflectionMapping,
  DirectionalLight,
  Fog,
  Frustum,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Texture,
  type Node,
} from 'three/webgpu';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { RenderHost, compileHidden, composeStack, drawLayers, type LayerRenderer, type PostEffect } from '../../src/render/RenderHost';
import { LoadedScene } from '../../src/world/scenes';
import { SceneSlots, surround, type Backdrop, type Surroundings } from '../../src/world/slots';
import { countingRenderer, rendererInNode } from './rendererInNode';

/** Records each render with the `autoClear` it was made under. */
function recorder(failOn?: Scene): LayerRenderer & { calls: { scene: unknown; autoClear: boolean }[] } {
  return {
    autoClear: true,
    calls: [],
    render(scene) {
      this.calls.push({ scene, autoClear: this.autoClear });
      if (scene === failOn) throw new Error('render failed');
    },
  };
}

describe('drawLayers', () => {
  const camera = new PerspectiveCamera();

  it('draws the scene, then the overlay uncleared, and puts autoClear back', () => {
    const scene = new Scene();
    const overlay = new Scene();
    const renderer = recorder();
    drawLayers(renderer, scene, camera, overlay);
    expect(renderer.calls).toEqual([
      { scene, autoClear: true },
      { scene: overlay, autoClear: false },
    ]);
    expect(renderer.autoClear).toBe(true);
  });

  it('puts autoClear back when the overlay fails to draw', () => {
    const overlay = new Scene();
    const renderer = recorder(overlay);
    expect(() => drawLayers(renderer, new Scene(), camera, overlay)).toThrow('render failed');
    expect(renderer.autoClear).toBe(true);
  });

  it('renders once with no overlay', () => {
    const renderer = recorder();
    drawLayers(renderer, new Scene(), camera, null);
    expect(renderer.calls).toHaveLength(1);
  });
});

describe('the post-processing stack', () => {
  it('folds its effects in order over the pass, each given the image so far and the pass', () => {
    const scene = pass(new Scene(), new PerspectiveCamera());
    const seen: [Node<'vec4'>, unknown][] = [];
    const first = vec4(1);
    const second = vec4(2);
    const effects: PostEffect[] = [
      (image, from) => {
        seen.push([image, from]);
        return first;
      },
      (image, from) => {
        seen.push([image, from]);
        return second;
      },
    ];
    expect(composeStack(effects, scene)).toBe(second);
    expect(seen).toEqual([
      [scene, scene],
      [first, scene],
    ]);
  });

  it('refuses an overlay on a host with an effect, in words', () => {
    const host = new RenderHost({ renderer: rendererInNode(), effects: [(image) => image] });
    expect(() => (host.overlay = new Scene())).toThrow(/post effect cannot draw an overlay/);
    expect(() => (host.overlay = null)).not.toThrow();
    const plain = new RenderHost({ renderer: rendererInNode() });
    const overlay = new Scene();
    plain.overlay = overlay;
    expect(plain.overlay).toBe(overlay);
  });
});

describe('compileHidden', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** What will surround the scene: this behind it, a light and a fog, where what is on the screen has neither. */
  function surroundings(scene: LoadedScene, shown: Backdrop['shown'] = null): Surroundings {
    const image = new Texture();
    image.mapping = CubeUVReflectionMapping;
    image.image = { width: 768, height: 1024 };
    const slots = new SceneSlots(new Scene());
    slots.background.claim(scene.root, { shown });
    slots.environment.claim(scene.root, { from: () => ({ image, rotation: 1 }), intensity: 0.5 });
    slots.fog.claim(scene.root, new Fog('#808080', 1, 100));
    slots.refresh([scene], null);
    return slots.drawnIn(scene, true);
  }

  /**
   * A scene built behind the one a world draws: boxes that cast shadows and that
   * they fall on, but for the first drawn, under a sun that has any or not.
   */
  async function built({ shadows }: { shadows: boolean }) {
    const { renderer, gpu } = await countingRenderer({ antialias: true });
    renderer.shadowMap.enabled = true;
    const scene = new LoadedScene(createEmptyScene('Level'), null, undefined, []);
    const sun = new DirectionalLight();
    sun.position.set(3, 10, 4);
    sun.castShadow = shadows;
    const boxes = [false, false, true].map((flatShading, index) => {
      const box = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ flatShading }));
      box.position.x = index * 2;
      box.renderOrder = index;
      box.castShadow = true;
      box.receiveShadow = index > 0;
      return box;
    });
    scene.root.add(sun, sun.target, ...boxes);

    const world = new Scene().add(scene.root);
    const view = new PerspectiveCamera();
    view.position.z = 10;
    world.updateMatrixWorld();
    renderer.render(world, view);
    gpu.written.length = 0;
    gpu.drawn.length = 0;
    return { renderer, gpu, scene, sun, boxes, world, view };
  }

  it('leaves no shader to write to the first frame of the scene, that of its shadows included', async () => {
    const { renderer, gpu, scene, world, view } = await built({ shadows: true });
    const around = surroundings(scene);
    await compileHidden(renderer, scene, around, view);
    expect(gpu.written).not.toEqual([]);

    gpu.written.length = 0;
    surround(world, around);
    scene.root.visible = true;
    renderer.render(world, view);
    expect(gpu.written).toEqual([]);
  });

  it('shows the scene for the call alone, on a stage of what will surround it, and leaves it where it hangs', async () => {
    const { renderer, scene, world, view } = await built({ shadows: false });
    const dome = new Mesh();
    const around = surroundings(scene, () => dome);
    const seen: boolean[] = [];
    const compiled = vi.spyOn(renderer, 'compileAsync').mockImplementation(async () => void seen.push(scene.root.visible));

    await compileHidden(renderer, scene, around, view);

    const [stage] = assertDefined(compiled.mock.lastCall, 'the compile');
    assert(stage instanceof Scene);
    expect(stage.children).toEqual([scene.root, dome]);
    expect(stage.environment).toBe(assertDefined(around.light, 'the light').image);
    expect(stage.environmentIntensity).toBe(0.5);
    expect(stage.fog).toBe(around.fog);
    expect(seen).toEqual([true]);
    expect(scene.root.visible).toBe(false);
    expect(scene.root.parent).toBe(world);
    expect(world.environment).toBeNull();
  });

  it('sees the scene whole, wherever it is, through a camera of the kind that will draw it', async () => {
    const { renderer, scene, boxes } = await built({ shadows: false });
    boxes[0]?.position.set(4e5, 0, 0);
    boxes[1]?.position.set(0, -3e5, 2e5);
    boxes[2]?.position.set(0, 1, -5e5);
    scene.root.updateMatrixWorld(true);

    for (const kind of [PerspectiveCamera, OrthographicCamera]) {
      const compiled = vi.spyOn(renderer, 'compileAsync').mockResolvedValue();
      await compileHidden(renderer, scene, surroundings(scene), new kind());
      const camera = assertDefined(compiled.mock.lastCall?.[1], 'the camera');
      expect(camera).toBeInstanceOf(kind);
      camera.updateMatrixWorld();
      const sight = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      expect(boxes.map((box) => sight.intersectsObject(box))).toEqual([true, true, true]);
    }
  });

  it('draws one mesh its shadows fall on, for them to be drawn, and none where nothing casts any', async () => {
    const { renderer, gpu, scene, sun, boxes, view } = await built({ shadows: true });
    await compileHidden(renderer, scene, surroundings(scene), view);
    const drawn = gpu.drawn.map(({ object, camera }) => [boxes.findIndex((box) => box === object), camera === sun.shadow.camera ? 'a shadow' : 'a view']);
    expect(drawn).toEqual([
      [0, 'a shadow'],
      [1, 'a shadow'],
      [2, 'a shadow'],
      [1, 'a view'],
    ]);
    // As the view draws it, and for its shadow: nothing more for being drawn elsewhere.
    expect(gpu.written.filter((object) => object === boxes[1])).toHaveLength(2);
    expect(renderer.getRenderTarget()).toBeNull();
    expect(renderer.getRenderObjectFunction()).toBeNull();

    const plain = await built({ shadows: false });
    await compileHidden(plain.renderer, plain.scene, surroundings(plain.scene), plain.view);
    expect(plain.gpu.drawn).toEqual([]);

    const off = await built({ shadows: true });
    off.sun.visible = false;
    await compileHidden(off.renderer, off.scene, surroundings(off.scene), off.view);
    expect(off.gpu.drawn).toEqual([]);
  });

  it('draws that mesh into what the view is drawn into, so that no pipeline is made for it alone', async () => {
    const { renderer, gpu, scene, world, view } = await built({ shadows: true });
    await compileHidden(renderer, scene, surroundings(scene), view);
    scene.root.visible = true;
    renderer.render(world, view);

    const into = gpu.drawn
      .filter(({ object, camera }) => camera.type === 'PerspectiveCamera' && object.receiveShadow)
      .map(({ context: { textures, sampleCount } }) => textures?.map(({ type, format, colorSpace }) => ({ type, format, colorSpace, sampleCount })));
    expect(into.length).toBeGreaterThan(1);
    expect(new Set(into.map((it) => JSON.stringify(it))).size).toBe(1);
  });

  it('draws nothing of a scene that was unloaded meanwhile', async () => {
    const { renderer, gpu, scene, view } = await built({ shadows: true });
    const compiled = compileHidden(renderer, scene, surroundings(scene), view);
    scene.unloaded = true;
    await compiled;
    expect(gpu.drawn).toEqual([]);
  });

  it('hides the scene again when it fails, as it compiles or as it draws', async () => {
    const { renderer, scene, view } = await built({ shadows: true });
    vi.spyOn(renderer, 'render').mockImplementation(() => {
      throw new Error('render failed');
    });
    await expect(compileHidden(renderer, scene, surroundings(scene), view)).rejects.toThrow('render failed');
    expect(scene.root.visible).toBe(false);
    expect(renderer.getRenderTarget()).toBeNull();
    expect(renderer.getRenderObjectFunction()).toBeNull();

    vi.spyOn(renderer, 'compileAsync').mockImplementation(() => {
      throw new Error('compile failed');
    });
    await expect(compileHidden(renderer, scene, surroundings(scene), view)).rejects.toThrow('compile failed');
    expect(scene.root.visible).toBe(false);
  });
});
