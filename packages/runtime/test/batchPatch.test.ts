import { assertDefined } from '@three-studio/core';
import {
  BatchedMesh,
  BoxGeometry,
  Color,
  DirectionalLight,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
} from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countingRenderer, rendererInNode } from './render/rendererInNode';

/**
 * three 0.185 draws a batch on WebGPU one member at a time: a call for each of
 * them, where the point of a batch is to make one. From r187 on, members side
 * by side that draw the same geometry are the instances of a single call.
 * `patches/three+0.185.1.patch` does so already: a level's six thousand props,
 * one geometry to a batch, take a call for each kind of prop.
 *
 * Asked of the installed build: what breaks is the patch silently not being
 * applied, after an install without the `postinstall` or a version that moves
 * the lines.
 */
describe('the batch patch', () => {
  /** A batch with a member for each name, a box or a sphere. */
  function batchOf(members: readonly ('box' | 'sphere')[], { indexed = true, wireframe = false } = {}) {
    const [box, sphere] = [new BoxGeometry(), new SphereGeometry()].map((shape) => (indexed ? shape : shape.toNonIndexed()));
    const batch = new BatchedMesh(members.length, 4000, 4000, new MeshStandardMaterial({ wireframe }));
    const shapes = { box: batch.addGeometry(assertDefined(box, 'box')), sphere: batch.addGeometry(assertDefined(sphere, 'sphere')) };
    for (const member of members) batch.setMatrixAt(batch.addInstance(shapes[member]), new Matrix4());
    batch.sortObjects = false;
    batch.perObjectFrustumCulled = false;
    return batch;
  }

  /** What three records in a pass for this batch, each call `[count, instances, first, first instance]`, and what it counts of it. */
  function drawnBy(batch: BatchedMesh) {
    const renderer = rendererInNode();
    const { material, geometry } = batch;
    // What its render list does before a draw: the members seen, in the order they are drawn.
    Reflect.apply(batch.onBeforeRender, batch, [renderer, null, new PerspectiveCamera(), geometry, material, null]);
    const calls: (readonly number[])[] = [];
    const pass = {
      setPipeline: () => undefined,
      setIndexBuffer: () => undefined,
      draw: (...call: readonly number[]) => void calls.push(call),
      drawIndexed: (count: number, instances: number, first: number, _base: number, instance: number) =>
        void calls.push([count, instances, first, instance]),
    };
    const draw: unknown = Reflect.get(renderer.backend, '_draw');
    if (typeof draw !== 'function') throw new Error('three no longer draws by `_draw`: read its WebGPU backend again.');
    const asked = { object: batch, material, context: { stencil: false }, getIndex: () => geometry.index };
    draw.call(renderer.backend, asked, renderer.info, {}, {}, [], [], {}, pass, { bindingGroups: [], attributes: {} });
    const { drawCalls, triangles } = renderer.info.render;
    return { calls, drawCalls, triangles };
  }

  const BOX = 36;
  const SPHERE = 2880;

  it('draws in one call the members side by side that share a geometry, each still an instance of its own', () => {
    expect(drawnBy(batchOf(['box', 'box', 'box', 'sphere', 'box', 'box']))).toEqual({
      calls: [
        [BOX, 3, 0, 0],
        [SPHERE, 1, BOX, 3],
        [BOX, 2, 0, 4],
      ],
      drawCalls: 3,
      triangles: (5 * BOX + SPHERE) / 3,
    });
  });

  it('leaves out a member that is not seen, its neighbours being side by side without it', () => {
    const batch = batchOf(['box', 'box', 'box', 'box']);
    batch.setVisibleAt(1, false);

    expect(drawnBy(batch).calls).toEqual([[BOX, 3, 0, 0]]);
  });

  it('does so without an index, and in wireframe', () => {
    const plain = drawnBy(batchOf(['box', 'box', 'sphere'], { indexed: false }));
    const wire = drawnBy(batchOf(['box', 'box', 'sphere'], { wireframe: true }));

    expect(plain.calls).toEqual([
      [BOX, 2, 0, 0],
      [SPHERE, 1, BOX, 2],
    ]);
    expect(wire.calls).toEqual([
      [2 * BOX, 2, 0, 0],
      [2 * SPHERE, 1, 2 * BOX, 2],
    ]);
  });

  it('draws nothing of a batch none of whose members is seen', () => {
    const batch = batchOf(['box', 'box']);
    batch.setVisibleAt(0, false);
    batch.setVisibleAt(1, false);

    expect(drawnBy(batch)).toEqual({ calls: [], drawCalls: 0, triangles: 0 });
  });
});

/**
 * three 0.185 writes the shader of every batch again, and once more for each pass
 * that draws it: 3 to 5 ms each, 500 for a scene of 36 batches under a shadowed
 * sun and with a reflection, all in the first frame it was drawn in. From r188
 * on, batches of a kind share the one they have in common, each lending it its
 * own textures as it is drawn; the patch does so already.
 */
describe.each([
  ['WebGPU', false],
  ['WebGL', true],
])('the batch patch, on %s', (_name, forceWebGL) => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A batch of two boxes of a colour, coloured one by one too or not. */
  function pair(color: string, tinted = false): BatchedMesh {
    const batch = new BatchedMesh(2, 24, 36, new MeshStandardMaterial({ color }));
    const box = batch.addGeometry(new BoxGeometry());
    for (const x of [-1, 1]) {
      const member = batch.addInstance(box);
      batch.setMatrixAt(member, new Matrix4().makeTranslation(x, 0, 0));
      if (tinted) batch.setColorAt(member, new Color(color));
    }
    batch.sortObjects = false;
    batch.perObjectFrustumCulled = false;
    return batch;
  }

  /** A scene of these, and what a frame of it asks of the GPU. */
  async function drawing(...batches: readonly BatchedMesh[]) {
    const { renderer, gpu } = await countingRenderer({ forceWebGL });
    const camera = new PerspectiveCamera();
    camera.position.z = 10;
    const scene = new Scene().add(new DirectionalLight(), ...batches);
    renderer.render(scene, camera);
    return {
      gpu,
      draw: () => renderer.render(scene, camera),
      written: () => gpu.written.filter((object) => object instanceof BatchedMesh).length,
    };
  }

  /** What three keeps the members of a batch in. */
  const membersOf = (batch: BatchedMesh): readonly unknown[] =>
    ['_matricesTexture', '_indirectTexture', '_colorsTexture'].map((name) => Reflect.get(batch, name)).filter((texture) => texture !== null);

  /** The groups each of these is bound in, each told by the batches whose members it holds. */
  const boundIn = (groups: Iterable<readonly unknown[]>, batches: readonly BatchedMesh[]): readonly (readonly number[])[] =>
    [...groups].flatMap((textures) => {
      const whose = batches.flatMap((batch, index) => (membersOf(batch).every((texture) => textures.includes(texture)) ? index : []));
      return whose.length === 0 ? [] : [whose];
    });

  it('writes one shader for the batches of a kind, each drawn with its own members', async () => {
    const batches = [pair('#ff0000'), pair('#00ff00'), pair('#0000ff')];
    const { gpu, written } = await drawing(...batches);

    expect(written()).toBe(1);
    expect(boundIn(gpu.bound.values(), batches)).toEqual([[0], [1], [2]]);
  });

  it('writes another for those whose members have a colour each', async () => {
    const batches = [pair('#ff0000'), pair('#00ff00', true), pair('#0000ff', true)];
    const { gpu, written } = await drawing(...batches);

    expect(written()).toBe(2);
    expect(boundIn(gpu.bound.values(), batches)).toEqual([[0], [1], [2]]);
  });

  it('sends the member that moved, whichever batch it is in, and nothing while none does', async () => {
    const batches = [pair('#ff0000'), pair('#00ff00'), pair('#0000ff')];
    const { gpu, draw } = await drawing(...batches);

    for (const batch of batches) {
      draw();
      const { sent } = gpu;
      draw();
      expect(gpu.sent).toBe(sent);
      batch.setMatrixAt(1, new Matrix4().makeTranslation(3, 0, 0));
      draw();
      expect(gpu.sent).toBe(sent + 1);
    }
  });
});
