import { assertDefined } from '@three-studio/core';
import { BatchedMesh, BoxGeometry, Matrix4, MeshStandardMaterial, PerspectiveCamera, SphereGeometry } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { rendererInNode } from './render/rendererInNode';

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
