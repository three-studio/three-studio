import { fixedId, type WorldOverlayId } from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import { Group } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { standInForTheBrowser, takeTheBrowserBack, worldRig } from '../../runtime/test/worldRig';
import { createConsoleService } from '../src/services/console';
import { GameOverlays, type OverlayDrawing, type WorldOverlay } from '../src/viewport/worldOverlays';
import { captureConsole } from './services';

/*
 * What the editor lays over the running game: every registered overlay's
 * drawing, made once with the viewport, updated and drawn while it is shown, in
 * one scene the render host draws over the game's image — or no scene at all
 * when nothing shown drew.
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

describe('the overlays over the game', () => {
  it('makes each drawing once, and updates and draws only the shown ones', async () => {
    const { world } = await worldRig([]);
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
    const { world } = await worldRig([]);
    const empty = stub(fixedId('worldOverlay', 'empty'), () => false);
    const overlays = new GameOverlays([empty.overlay], createConsoleService());

    expect(overlays.draw(world, new Set())).toBeNull();
    expect(overlays.draw(world, shownOf(empty.overlay))).toBeNull();
    expect(empty.made[0]?.updates).toBe(1);
  });

  it('sets aside an overlay that throws, said once, and draws the others', async () => {
    const { world } = await worldRig([]);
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
