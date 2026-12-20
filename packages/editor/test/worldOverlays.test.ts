import { createPhysicsSettings, createRenderingSettings, fixedId, type WorldOverlayId } from '@three-studio/core';
import { AssetCache, NULL_ASSET_RESOLVER, StudioTime, World, type DebugLines } from '@three-studio/runtime';
import { BufferAttribute, Group, LineSegments } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { ground, physicsRig, standInForTheBrowser, takeTheBrowserBack, withBody } from '../../runtime/test/physics/rig';
import { builtInRegistries, withoutPhysics } from '../../runtime/test/registries';
import { createConsoleService } from '../src/services/console';
import { PhysicsDebug, physicsDebugOverlay } from '../src/viewport/PhysicsDebug';
import { GameOverlays, type OverlayDrawing, type WorldOverlay } from '../src/viewport/worldOverlays';
import { captureConsole } from './services';

/*
 * What the editor lays over the running game: every registered overlay's
 * drawing, made once with the viewport, updated and drawn while it is shown, in
 * one scene the render host draws over the game's image — or no scene at all
 * when nothing shown drew. Rapier's debug view is the first.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** A stand-in overlay: what it was made and asked, and what it answers. */
function stub(id: WorldOverlayId, answer: (world: World) => boolean = () => true) {
  const made: { updates: number; disposed: boolean }[] = [];
  const overlay: WorldOverlay = {
    id,
    create: (): OverlayDrawing => {
      const drawing = { updates: 0, disposed: false };
      made.push(drawing);
      return {
        root: new Group(),
        update: (world) => {
          drawing.updates += 1;
          return answer(world);
        },
        dispose: () => {
          drawing.disposed = true;
        },
      };
    },
  };
  return { overlay, made };
}

const shownOf = (...overlays: WorldOverlay[]): ReadonlySet<WorldOverlayId> => new Set(overlays.map(({ id }) => id));

/** A running world with physics: a ground and a ball. */
async function running(): Promise<World> {
  return (await physicsRig([ground(), withBody('sphere', [0, 2, 0])])).world;
}

/** The same scene running without physics, as a build without the module would. */
async function withoutRapier(): Promise<World> {
  const registries = builtInRegistries();
  const world = await World.play({
    time: new StudioTime(),
    document: sceneWith([ground(), withBody('sphere', [0, 2, 0])]),
    registries: withoutPhysics(registries),
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    rendering: createRenderingSettings(),
    physicsSettings: createPhysicsSettings(),
  });
  onTestFinished(() => world.dispose());
  return world;
}

describe('the overlays over the game', () => {
  it('makes each drawing once, and updates and draws only the shown ones', async () => {
    const world = await withoutRapier();
    const a = stub(fixedId('worldOverlay', 'a'));
    const b = stub(fixedId('worldOverlay', 'b'));
    const overlays = new GameOverlays([a.overlay, b.overlay], createConsoleService());

    const scene = overlays.draw(world, shownOf(a.overlay));
    overlays.draw(world, shownOf(a.overlay));

    expect(a.made).toHaveLength(1);
    expect(b.made).toHaveLength(1);
    expect(a.made[0]?.updates).toBe(2);
    expect(b.made[0]?.updates).toBe(0);
    expect(scene?.children.map((root) => root.visible)).toEqual([true, false]);
  });

  it('answers no scene when nothing shown drew, so the game gets no overlay pass', async () => {
    const world = await withoutRapier();
    const empty = stub(fixedId('worldOverlay', 'empty'), () => false);
    const overlays = new GameOverlays([empty.overlay], createConsoleService());

    expect(overlays.draw(world, new Set())).toBeNull();
    expect(overlays.draw(world, shownOf(empty.overlay))).toBeNull();
    expect(empty.made[0]?.updates).toBe(1);
  });

  it('sets aside an overlay that throws, said once, and draws the others', async () => {
    const world = await withoutRapier();
    const console = createConsoleService();
    const lines = captureConsole(console);
    const broken = stub(fixedId('worldOverlay', 'probe.broken'), () => {
      throw new Error('boom');
    });
    const fine = stub(fixedId('worldOverlay', 'fine'));
    const overlays = new GameOverlays([broken.overlay, fine.overlay], console);
    const shown = shownOf(broken.overlay, fine.overlay);

    const scene = overlays.draw(world, shown);
    overlays.draw(world, shown);

    expect(scene?.children).toHaveLength(1);
    expect(broken.made[0]).toEqual({ updates: 1, disposed: true });
    expect(fine.made[0]?.updates).toBe(2);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('The world overlay probe.broken threw');
  });

  it('disposes every drawing with the holder', () => {
    const a = stub(fixedId('worldOverlay', 'a'));
    const b = stub(fixedId('worldOverlay', 'b'));
    new GameOverlays([a.overlay, b.overlay], createConsoleService()).dispose();
    expect([a.made[0]?.disposed, b.made[0]?.disposed]).toEqual([true, true]);
  });
});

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
    const world = await running();
    const overlays = new GameOverlays([physicsDebugOverlay], createConsoleService());

    const scene = overlays.draw(world, shownOf(physicsDebugOverlay));
    const [lines] = scene?.children ?? [];
    expect(lines).toBeInstanceOf(LineSegments);
    expect(lines instanceof LineSegments && lines.geometry.drawRange.count).toBeGreaterThan(0);

    expect(overlays.draw(await withoutRapier(), shownOf(physicsDebugOverlay))).toBeNull();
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
