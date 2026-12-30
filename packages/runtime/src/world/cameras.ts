import type { Disposable } from '@three-studio/core';
import { OrthographicCamera, PerspectiveCamera, type Camera } from 'three/webgpu';
import { sceneRootOf, type SceneRoot } from './scenes';

/**
 * How strongly each kind of camera claims the view. Something driving the view
 * — a player, a vehicle, a cutscene rig — is the view you are in, over the
 * camera a scene marks main, over any other the scene holds.
 */
export const CAMERA_PRIORITY = { driven: 2, main: 1, authored: 0 } as const;

interface Claim {
  /** What is drawn through, so long as the claim holds. */
  readonly viewpoint: Camera;
  readonly priority: number;
}

/**
 * Which camera a world is drawn through: whoever claims the view, the highest
 * priority winning and the first to claim among equals, else a default view.
 *
 * A claim counts once no scene root above its camera is hidden: a scene's
 * main camera claims as the scene is built behind the one playing, and takes
 * the view when its scene starts and is shown (`refresh`).
 *
 * Claimed by what owns a camera — the camera component as it mounts, a
 * behaviour driving one — so that the world names none of them. Chosen when a
 * host asks, once for all that came or went since: chosen at each, the claims
 * were walked for every one, and three thousand cameras took 247 ms to come
 * and 212 to go.
 */
export class CameraClaims {
  private readonly claims = new Set<Claim>();
  /** Posed as the world always posed it: looking at the origin from up and back. */
  private readonly fallback = new PerspectiveCamera(60, 16 / 9, 0.1, 5000);
  /** The claim that wins, `null` when none counts; `undefined` until it is asked for again. */
  private winner: Claim | null | undefined;
  /** What the host last said, kept for a camera that claims afterwards; `null` until it says. */
  private aspect: number | null = null;

  constructor() {
    this.fallback.position.set(8, 6, 12);
    this.fallback.lookAt(0, 0, 0);
  }

  /** The camera to draw through now. */
  get active(): Camera {
    return this.chosen()?.viewpoint ?? this.fallback;
  }

  /** Claims the view for `camera` at `priority` until the result is disposed. */
  claim(camera: Camera, priority: number): Disposable {
    const claim: Claim = { viewpoint: camera, priority };
    this.claims.add(claim);
    if (this.aspect !== null) fit(camera, this.aspect);
    this.refresh();
    return {
      dispose: () => {
        if (this.claims.delete(claim)) this.refresh();
      },
    };
  }

  /**
   * Fits every camera that claims the view, and the default one, to a canvas
   * of this width over height — and every one that claims it later.
   *
   * One rule for every host: a perspective camera takes the aspect, and an
   * orthographic one keeps the vertical extent the document gave it and widens
   * to the canvas. The editor's Play used to fit perspective cameras alone, so
   * an orthographic scene was stretched there and right in a build.
   */
  setAspect(aspect: number): void {
    this.aspect = aspect;
    fit(this.fallback, aspect);
    for (const { viewpoint } of this.claims) fit(viewpoint, aspect);
  }

  /** To be chosen again: a scene was shown or taken away, and the claims under it count or go with it. */
  refresh(): void {
    this.winner = undefined;
  }

  /** What is wrong with the view, said once a scene has started. */
  diagnose(): readonly string[] {
    return this.chosen() ? [] : ['No camera; using a default view.'];
  }

  /** The camera to draw through once the scene of `coming`, built and not started, is up, and that of `leaving` gone. */
  drawnIn(coming: SceneRoot, leaving: SceneRoot | null): Camera {
    return this.first((root) => root === coming || (root !== leaving && root?.visible !== false))?.viewpoint ?? this.fallback;
  }

  private chosen(): Claim | null {
    // One whose scene is built and not started does not count.
    if (this.winner === undefined) this.winner = this.first((root) => root?.visible !== false);
    return this.winner;
  }

  /** The claim that wins among those of the scenes that count, `null` being that of a camera in none. */
  private first(counts: (root: SceneRoot | null) => boolean): Claim | null {
    let winner: Claim | null = null;
    for (const claim of this.claims) {
      if (!counts(sceneRootOf(claim.viewpoint))) continue;
      if (winner === null || claim.priority > winner.priority) winner = claim;
    }
    return winner;
  }
}

function fit(camera: Camera, aspect: number): void {
  if (camera instanceof PerspectiveCamera) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  } else if (camera instanceof OrthographicCamera) {
    // The document stores a vertical extent; the width follows the canvas.
    const height = (camera.top - camera.bottom) / 2;
    camera.left = -height * aspect;
    camera.right = height * aspect;
    camera.updateProjectionMatrix();
  }
}
