import type { DebugLines } from '@three-studio/physics/runtime';
import { BufferAttribute, LineSegments } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ground, physicsRig, standInForTheBrowser, takeTheBrowserBack, withBody } from './rig';
import { worldRig } from '../../../packages/runtime/test/worldRig';
import { createConsoleService } from '../../../packages/editor/src/services/console';
import { PhysicsDebug, physicsDebugOverlay } from '../src/editor/PhysicsDebug';
import { GameOverlays } from '../../../packages/editor/src/viewport/worldOverlays';

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** `count` white segments. */
function segments(count: number): DebugLines {
  return {
    vertices: Float32Array.from({ length: count * 6 }, (_, i) => i),
    colors: new Float32Array(count * 8).fill(1),
  };
}

/** How many points the lines draw, and the attributes they read. */
function drawn(debug: PhysicsDebug) {
  const position = debug.root.geometry.getAttribute('position');
  const color = debug.root.geometry.getAttribute('color');
  if (!(position instanceof BufferAttribute) || !(color instanceof BufferAttribute)) {
    throw new Error('The lines have no position or colour attribute.');
  }
  return { points: debug.root.geometry.drawRange.count, position, color };
}

describe("Rapier's debug view over the game", () => {
  it('draws the lines a world with physics hands, and nothing from one without', async () => {
    const scenery = () => [ground(), withBody('sphere', [0, 2, 0])];
    const { world } = await physicsRig(scenery());
    const overlays = new GameOverlays([physicsDebugOverlay], createConsoleService());
    const shown = new Set([physicsDebugOverlay.id]);

    const scene = overlays.draw(world, shown);
    const [lines] = scene?.children ?? [];
    expect(lines).toBeInstanceOf(LineSegments);
    expect(lines instanceof LineSegments && lines.geometry.drawRange.count).toBeGreaterThan(0);

    // As a build without the module runs the same scene.
    expect(overlays.draw((await worldRig(scenery())).world, shown)).toBeNull();
  });

  it('draws the lines it is handed, grows its buffers, and copies nothing twice', () => {
    const debug = new PhysicsDebug();

    expect(debug.show(segments(2))).toBe(true);
    expect(drawn(debug).points).toBe(4);

    const ten = segments(10);
    debug.show(ten);
    const grown = drawn(debug);
    expect(grown.points).toBe(20);
    expect(grown.position.count).toBeGreaterThanOrEqual(20);
    expect(Array.from(grown.position.array.subarray(0, 60))).toEqual(Array.from(ten.vertices));
    // Rapier's RGBA, alpha included.
    expect(grown.color.itemSize).toBe(4);
    expect(Array.from(grown.color.array.subarray(0, 80))).toEqual(Array.from(ten.colors));

    const versions = [grown.position.version, grown.color.version];
    debug.show(ten);
    expect([drawn(debug).position.version, drawn(debug).color.version]).toEqual(versions);

    // Fewer lines draw fewer points from the buffers they have.
    debug.show(segments(1));
    expect(drawn(debug).points).toBe(2);
    expect(drawn(debug).position).toBe(grown.position);
    expect(debug.show(segments(0))).toBe(false);

    debug.dispose();
  });
});
