import type { Disposable } from '@three-studio/core';
import type { Color, Fog, FogExp2, Object3D, Scene, Texture } from 'three/webgpu';
import { sceneRootOf, type SceneRoot } from './scenes';

/** What is drawn behind everything. */
export interface Backdrop {
  /** A colour, an equirectangular image, or `null` where a mesh of the scene covers everything. */
  readonly shown: Color | Texture | null;
  /** An image's, from 0 to 1. */
  readonly blur: number;
  readonly intensity: number;
  /** An image's, around the vertical, in radians. */
  readonly rotation: number;
}

/** The image a scene is lit by. */
export interface ImageLight {
  readonly image: Texture | null;
  readonly intensity: number;
  /** Around the vertical, in radians. */
  readonly rotation: number;
}

export interface SlotClaim<T> extends Disposable {
  /**
   * What it is drawn with from now on, while it is the one drawn. A colour or a
   * fog that only changes keeps its object, written in place: three builds
   * every material again for another one.
   */
  set(value: T): void;
}

interface Claim<T> {
  readonly at: Object3D;
  value: T;
}

const NOTHING_BEHIND: Backdrop = { shown: null, blur: 0, intensity: 1, rotation: 0 };
const NO_LIGHT: ImageLight = { image: null, intensity: 1, rotation: 0 };

/** One thing a world draws one of, and who claims it. */
export class SceneSlot<T> {
  private readonly claims = new Set<Claim<T>>();

  constructor(
    private readonly name: string,
    private readonly changed: () => void,
  ) {}

  /**
   * Claims it for `value` until the result is disposed. `at` says for which
   * scene: what claims, wherever it hangs once it is mounted, or the world's own
   * root for what belongs to no scene.
   */
  claim(at: Object3D, value: T): SlotClaim<T> {
    const claim: Claim<T> = { at, value };
    this.claims.add(claim);
    this.changed();
    return {
      set: (next) => {
        claim.value = next;
        this.changed();
      },
      dispose: () => {
        if (this.claims.delete(claim)) this.changed();
      },
    };
  }

  /** The value drawn: the first scene's in `order`, the oldest of its own; `null` when none counts. */
  drawn(order: readonly SceneRoot[]): T | null {
    let drawn: Claim<T> | null = null;
    let first = Infinity;
    for (const claim of this.claims) {
      const rank = rankOf(claim.at, order);
      if (rank === -1 || rank >= first) continue;
      drawn = claim;
      first = rank;
    }
    return drawn === null ? null : drawn.value;
  }

  diagnose(order: readonly SceneRoot[]): readonly string[] {
    const counted = [...this.claims].filter(({ at }) => rankOf(at, order) !== -1).length;
    if (counted < 2) return [];
    return [`The ${this.name} is claimed ${counted} times and one is drawn: the active scene’s first, then the oldest.`];
  }
}

/** Where the scene `at` is in comes among those that are up, `-1` when it is not: what is in none is the world's, and the active one's. */
function rankOf(at: Object3D, order: readonly SceneRoot[]): number {
  const root = sceneRootOf(at);
  return root === null ? 0 : order.indexOf(root);
}

/**
 * What a world draws one of, where it holds several scenes: what is behind
 * everything, the image that lights it, its fog.
 *
 * Each is claimed, as a camera claims the view, by whatever has one to give, and
 * one claim is drawn: the active scene's first, then the others' in the order
 * they were loaded, the oldest within a scene, and never one of a scene built
 * and not started. Chosen as the frame is prepared, once for all that changed
 * since the last, when what claims hangs in its scene.
 *
 * Nothing else writes these on three's `Scene`: two that did would each undo the
 * other's.
 */
export class SceneSlots {
  /** The scenes that are up, the active one first, then in the order they were loaded. */
  private order: readonly SceneRoot[] = [];
  /** What is drawn may be another since it was last written. */
  private moved = false;
  private readonly changed = (): void => {
    this.moved = true;
  };

  readonly background = new SceneSlot<Backdrop>('background', this.changed);
  readonly environment = new SceneSlot<ImageLight>('environment light', this.changed);
  readonly fog = new SceneSlot<Fog | FogExp2>('fog', this.changed);

  constructor(private readonly scene: Scene) {}

  /** To be chosen again among these: a scene came up, went, or was made the active one. */
  refresh(order: readonly SceneRoot[]): void {
    this.order = order;
    this.moved = true;
  }

  /** Writes on three's scene what is drawn now: before each draw, and nothing while nothing changed. */
  apply(): void {
    if (!this.moved) return;
    this.moved = false;
    const { scene, order } = this;

    const backdrop = this.background.drawn(order) ?? NOTHING_BEHIND;
    scene.background = backdrop.shown;
    scene.backgroundBlurriness = backdrop.blur;
    scene.backgroundIntensity = backdrop.intensity;
    scene.backgroundRotation.set(0, backdrop.rotation, 0);

    const light = this.environment.drawn(order) ?? NO_LIGHT;
    scene.environment = light.image;
    scene.environmentIntensity = light.intensity;
    scene.environmentRotation.set(0, light.rotation, 0);

    scene.fog = this.fog.drawn(order);
  }

  /** What is claimed and not drawn, said once a scene has started: nothing on the screen shows it. */
  diagnose(): readonly string[] {
    return [this.background, this.environment, this.fog].flatMap((slot) => slot.diagnose(this.order));
  }
}
