import { BoxGeometry } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { ResourceArena } from '../../src/systems/ResourceArena';

/*
 * The pool, the queue, and the one rule that ties them: **nothing is freed
 * inside a sync**.
 *
 * One of the twelve bugs found when the scene layer was rewritten was here, and
 * it was no wrong line but a cadence: the queue was drained by whatever ran next
 * rather than by the frame.
 */

describe('counting references', () => {
  it('hands back the same value and frees it only when the last holder lets go', () => {
    const arena = new ResourceArena();
    const first = arena.geometry('box', () => new BoxGeometry());
    const second = arena.geometry('box', () => new BoxGeometry());

    // A thousand instances of one prefab are one set of buffers. That is the
    // whole reason prefabs are held by reference.
    expect(second).toBe(first);
    expect(arena.sizes.geometries).toBe(1);

    arena.releaseGeometry('box');
    expect(arena.sizes.geometries).toBe(1);
    arena.releaseGeometry('box');
    expect(arena.sizes.geometries).toBe(0);
  });

  it('builds again after the pool has let go', () => {
    const arena = new ResourceArena();
    arena.geometry('box', () => new BoxGeometry());
    arena.releaseGeometry('box');

    const rebuilt = arena.geometry('box', () => new BoxGeometry());
    expect(rebuilt).toBeInstanceOf(BoxGeometry);
    expect(arena.sizes.geometries).toBe(1);
  });
});

describe('when things are actually freed', () => {
  it('defers to the frame rather than to the release', () => {
    const arena = new ResourceArena();
    let disposed = 0;
    const geometry = new BoxGeometry();
    geometry.dispose = () => {
      disposed += 1;
    };

    arena.geometry('box', () => geometry);
    arena.releaseGeometry('box');

    // `WebGPURenderer.render` returns a promise the loops do not await, so
    // a buffer freed here is handed to a pass still being encoded — a crash,
    // not a dropped frame. Two syncs can also land in one microtask, which is
    // what made "a frame old now" false.
    expect(disposed).toBe(0);

    arena.flush();
    expect(disposed).toBe(1);
  });

  it('frees a retired object once and only once', () => {
    const arena = new ResourceArena();
    let disposed = 0;
    arena.retire({ dispose: () => void (disposed += 1) });

    arena.flush();
    arena.flush();
    expect(disposed).toBe(1);
  });
});

describe('shutting down', () => {
  it('frees the geometries still held and the queue together', () => {
    const arena = new ResourceArena();
    let disposed = 0;
    arena.geometry('box', () => new BoxGeometry()).addEventListener('dispose', () => (disposed += 1));
    arena.retire({ dispose: () => void (disposed += 1) });

    arena.disposeAll();

    // Nothing is rendering any more, so there is nothing left to wait for —
    // which is why this is the one place that frees without a frame.
    expect(disposed).toBe(2);
    expect(arena.sizes).toEqual({ geometries: 0 });
  });
});
