import type { WorldOverlayId } from '@three-studio/core';
import type { World } from '@three-studio/runtime';
import { Scene, type Object3D } from 'three/webgpu';
import type { ConsoleService } from '../services/console';

/*
 * What the editor lays over the running game: a solver's view of its bodies, a
 * navmesh, audio ranges, each a module's. Over the game only — what Play draws
 * in its world's scene stays what a build draws, so an overlay is a scene of
 * its own, drawn after the game's image through the game's camera (the render
 * host's overlay scene).
 *
 * Below the services: the viewport holds these, so this file imports neither
 * the services nor `registries.ts` (the console service's type only).
 */

/** One thing the editor can lay over the game, registered by id; its toggle is a command (`overlayToggle`). */
export interface WorldOverlay {
  readonly id: WorldOverlayId;
  /** Made with the viewport; it allocates what it draws at its first update. */
  create(): OverlayDrawing;
}

/** An overlay as one viewport draws it. */
export interface OverlayDrawing {
  /** Laid over the game's image through its camera, never in its world's scene. */
  readonly root: Object3D;
  /** Each frame the game is seen with it shown: draws the world as it is; whether anything shows. */
  update(world: World): boolean;
  dispose(): void;
}

/** A drawing and the overlay it was made from, for the shown set and the fault. */
interface Held {
  readonly id: WorldOverlayId;
  readonly drawing: OverlayDrawing;
}

/**
 * Every registered overlay's drawing, for one viewport, in one scene.
 *
 * One scene rather than one per overlay: the render host draws one overlay
 * scene a frame, and a root that is hidden costs nothing in it. A frame where
 * no shown overlay drew answers `null`, so the host makes no pass at all — what
 * the game cost before there were overlays.
 */
export class GameOverlays {
  private readonly scene = new Scene();
  private readonly held: Held[] = [];

  constructor(
    overlays: readonly WorldOverlay[],
    private readonly console: ConsoleService,
  ) {
    for (const overlay of overlays) {
      try {
        const drawing = overlay.create();
        drawing.root.visible = false;
        this.scene.add(drawing.root);
        this.held.push({ id: overlay.id, drawing });
      } catch (error) {
        this.console.fault({ kind: 'world overlay', id: overlay.id }, error);
      }
    }
  }

  /** The overlay scene for this frame, or `null` when no shown overlay drew: then no pass at all. */
  draw(world: World, shown: ReadonlySet<WorldOverlayId>): Scene | null {
    let drew = false;
    // Backwards, so that one set aside leaves the rest of the walk as it was.
    for (let i = this.held.length - 1; i >= 0; i -= 1) {
      const held = this.held[i];
      if (held === undefined) continue;
      const { id, drawing } = held;
      if (!shown.has(id)) {
        drawing.root.visible = false;
        continue;
      }
      // In place, not through `contained`: this runs each frame, and a closure
      // per overlay per frame would be garbage on the path that never throws.
      try {
        drawing.root.visible = drawing.update(world);
        drew ||= drawing.root.visible;
      } catch (error) {
        this.setAside(i, error);
      }
    }
    return drew ? this.scene : null;
  }

  dispose(): void {
    for (const { drawing } of this.held) drawing.dispose();
    this.held.length = 0;
    this.scene.clear();
  }

  /** An overlay that threw: out for the window, its drawing taken down, said once. */
  private setAside(index: number, error: unknown): void {
    const [held] = this.held.splice(index, 1);
    if (held === undefined) return;
    this.console.fault({ kind: 'world overlay', id: held.id }, error);
    held.drawing.root.removeFromParent();
    try {
      held.drawing.dispose();
    } catch {
      // Its `dispose` threw too: the fault is said already, and its root is
      // out of the scene before it was called.
    }
  }
}
