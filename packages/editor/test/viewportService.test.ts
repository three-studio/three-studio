import { fixedId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { TRANSFORM_SPACES } from '../src/services/viewportState';
import { physicsDebugOverlay } from '../src/viewport/PhysicsDebug';
import { testServices } from './services';

/*
 * The edit view's state is the viewport service's: each window holds its own,
 * starts where the editor always has, and changes only through the service.
 */

describe("the viewport service's state", () => {
  it('starts where a window always has: Move, world space, on the origin, gizmos, grid and stats on, no overlay', () => {
    const state = testServices().viewport.store.getState();
    expect(state.overlays.size).toBe(0);
    expect(state).toMatchObject({
      tool: 'translate',
      transformSpace: 'world',
      pivotMode: 'pivot',
      snapEnabled: false,
      showGizmos: true,
      showGrid: true,
      showStats: true,
      animated: false,
      backend: null,
      rendererError: null,
    });
  });

  it('steps the handle space in the order the toolbar lists, wrapping', () => {
    const { viewport } = testServices();
    const visited = TRANSFORM_SPACES.map(() => {
      viewport.cycleTransformSpace();
      return viewport.store.getState().transformSpace;
    });
    expect(visited).toEqual(['local', 'parent', 'world']);
  });

  it("is one window's: a toggle in one leaves the other's as it was", () => {
    const first = testServices().viewport;
    const second = testServices().viewport;
    first.toggleGrid();
    first.toggleOverlay(physicsDebugOverlay.id);
    first.setTool(fixedId('viewportTool', 'rotate'));

    expect(first.store.getState()).toMatchObject({ showGrid: false, tool: 'rotate' });
    expect([...first.store.getState().overlays]).toEqual([physicsDebugOverlay.id]);
    expect(second.store.getState()).toMatchObject({ showGrid: true, tool: 'translate' });
    expect(second.store.getState().overlays.size).toBe(0);
  });

  it('publishes the counters in one write, the fly speed with them', () => {
    const { viewport } = testServices();
    const heard: number[] = [];
    const stop = viewport.store.subscribe((state) => heard.push(state.fps));
    viewport.setStats({ fps: 58, drawCalls: 12, triangles: 3400, flySpeed: 14 });
    stop();

    expect(heard).toEqual([58]);
    expect(viewport.store.getState()).toMatchObject({ drawCalls: 12, triangles: 3400, flySpeed: 14 });
  });

  it('says why a viewport could not be made, to whoever asked', async () => {
    // No document in node, so the renderer's canvas cannot be made: the
    // failure a window with no GPU adapter meets at the same place.
    const { viewport } = testServices();
    await expect(viewport.acquire()).rejects.toThrow();

    expect(viewport.store.getState().rendererError).toMatch(/document/);
    expect(viewport.current()).toBeNull();
    // The same answer for a later ask: the view is not tried again.
    await expect(viewport.acquire()).rejects.toThrow();
  });
});
