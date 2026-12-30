import { hierarchyOrder, type Disposable, type EntityId, type SceneDoc } from '@three-studio/core';
import { Color, Object3D, type Fog, type FogExp2, type Scene, type Texture } from 'three/webgpu';
import { resolveEntityId } from '../systems/identity';
import { SceneRoot, type LoadedScene } from './scenes';

/** An image a scene is lit by. */
export interface ImageLight {
  readonly image: Texture;
  /** Around the vertical, in radians. */
  readonly rotation: number;
}

/** What is drawn behind everything. */
export interface Backdrop {
  /**
   * A colour, an equirectangular image, an object that covers everything, or
   * `null` for the grey of a scene with nothing behind it. An object hangs in
   * three's `Scene` itself, for as long as it is the one drawn: under what
   * claims it, it would be picked, outlined and framed with its entity.
   */
  readonly shown: Color | Texture | Object3D | null;
  /** An image's, from 0 to 1. */
  readonly blur: number;
  /** An image's. */
  readonly intensity: number;
  /** An image's, around the vertical, in radians. */
  readonly rotation: number;
  /** The light it casts, `null` while it has none to give. Asked for only when a light takes it: a sky's is a capture. */
  readonly casts?: () => ImageLight | null;
}

/** The light all around a scene. */
export interface EnvironmentLight {
  /** An image's, or what is drawn behind the scene casts; `null` while there is none to give. */
  readonly from: ImageLight | 'background' | null;
  readonly intensity: number;
}

/** What is drawn of the three. */
export interface Surroundings {
  readonly background: Backdrop;
  readonly light: (ImageLight & Pick<EnvironmentLight, 'intensity'>) | null;
  readonly fog: Fog | FogExp2 | null;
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
  readonly follow: (drawn: boolean) => void;
}

/** Behind a scene that has nothing there. three clears to black, in which nothing unlit is seen. */
const GREY = new Color('#2b2f33');

const NOTHING_BEHIND: Backdrop = { shown: null, blur: 0, intensity: 1, rotation: 0 };

/** One thing a world draws one of, and who claims it. */
export class SceneSlot<T> {
  private readonly claims = new Set<Claim<T>>();
  /** The one drawn, as each was last told. */
  private drawn: Claim<T> | null = null;

  constructor(private readonly changed: () => void) {}

  /**
   * Claims it for `value` until the result is disposed. `at` says for which
   * entity, and so in which scene: what claims, wherever it hangs once it is
   * mounted, or the world's own root for what belongs to no scene. `follow` is
   * told when it becomes the one drawn, and when it no longer is, at once when
   * that is because it is given back.
   */
  claim(at: Object3D, value: T, follow: (drawn: boolean) => void = () => {}): SlotClaim<T> {
    const claim: Claim<T> = { at, value, follow };
    this.claims.add(claim);
    this.changed();
    return {
      set: (next) => {
        claim.value = next;
        this.changed();
      },
      dispose: () => {
        if (!this.claims.delete(claim)) return;
        if (claim === this.drawn) this.draw(null);
        this.changed();
      },
    };
  }

  /** Has `claim` be the one drawn, both told, and answers what it is drawn with. */
  draw(claim: Claim<T> | null): T | null {
    if (claim !== this.drawn) {
      this.drawn?.follow(false);
      this.drawn = claim;
      claim?.follow(true);
    }
    // Read once told: it may have been given another value for it.
    return claim?.value ?? null;
  }

  /** The claims that count, scene by scene as `order` has them: in one list where it has none, as in the edit view. */
  counted(order: readonly LoadedScene[]): readonly (readonly Claim<T>[])[] {
    const counted = Array.from({ length: Math.max(order.length, 1) }, (): Claim<T>[] => []);
    for (const claim of this.claims) counted[placeOf(claim.at, order)]?.push(claim);
    return counted;
  }
}

/**
 * Where the scene `at` is in comes in `order`; `-1` when it is not there, or
 * hidden, itself or by what is above it. What is in no scene is the world's, and
 * so the active one's.
 */
function placeOf(at: Object3D, order: readonly LoadedScene[]): number {
  for (let object: Object3D | null = at; object !== null; object = object.parent) {
    // Hidden itself until its scene starts, which `order` answers for.
    if (object instanceof SceneRoot) return order.findIndex(({ root }) => root === object);
    if (!object.visible) return -1;
  }
  return 0;
}

/** As the Hierarchy lists their entities, what is no entity's first. */
function inHierarchy<T>(claims: readonly Claim<T>[], document: SceneDoc): readonly Claim<T>[] {
  const places = new Map<EntityId | undefined, number>(hierarchyOrder(document).map((id, place) => [id, place]));
  const placeIn = ({ at }: Claim<T>): number => places.get(resolveEntityId(at)) ?? -1;
  return [...claims].sort((a, b) => placeIn(a) - placeIn(b));
}

/**
 * What a world draws one of, where it holds several scenes, each with entities
 * that may bring one: what is behind everything, the light all around, the fog.
 *
 * Each is claimed, as a camera claims the view, by whatever has one to give, and
 * one claim is drawn: the active scene's, then the others' in the order they
 * were loaded; within a scene, the first in the Hierarchy, which the person sees
 * and its file keeps — the oldest claim is the order of the edits, and another
 * one once the scene is opened again. Never one of what is hidden, nor of a
 * scene built and not started. Chosen as the frame is prepared, once for all
 * that changed since the last, when what claims hangs in its scene.
 *
 * Nothing else writes these on three's `Scene`: two that did would each undo the
 * other's.
 */
export class SceneSlots {
  /** The world's scenes, in the order they were loaded, and its active one; none in the edit view. */
  private scenes: readonly LoadedScene[] = [];
  private active: LoadedScene | null = null;
  /** The world's document as it was last synced, for its Hierarchy. */
  private document: SceneDoc | null = null;
  /** What covers everything, in three's scene. */
  private cover: Object3D | null = null;
  /** What is drawn may be another since it was last written. */
  private moved = false;
  /** To be chosen again: one was claimed, given another value or given back, or an entity was shown, hidden or moved. */
  readonly changed = (): void => {
    this.moved = true;
  };

  readonly background = new SceneSlot<Backdrop>(this.changed);
  readonly environment = new SceneSlot<EnvironmentLight>(this.changed);
  readonly fog = new SceneSlot<Fog | FogExp2>(this.changed);

  constructor(private readonly scene: Scene) {}

  /** To be chosen again among these, the world's own list: a scene came up, went, or was made the active one. */
  refresh(scenes: readonly LoadedScene[], active: LoadedScene | null): void {
    this.scenes = scenes;
    this.active = active;
    this.changed();
  }

  /** To be chosen again by this Hierarchy: another document at each edit, where a game changes the one it has. */
  synced(document: SceneDoc): void {
    if (document === this.document) return;
    this.document = document;
    this.changed();
  }

  /** Writes on three's scene what is drawn now: before each draw, and nothing while nothing changed. */
  apply(): void {
    if (!this.moved) return;
    this.moved = false;
    const { scene } = this;
    const order = this.order(this.active);
    const { background, light, fog } = surroundings(
      this.background.draw(this.first(this.background, order)),
      this.environment.draw(this.first(this.environment, order)),
      this.fog.draw(this.first(this.fog, order)),
    );

    const cover = background.shown instanceof Object3D ? background.shown : null;
    if (cover !== this.cover) {
      this.cover?.removeFromParent();
      if (cover !== null) scene.add(cover);
      this.cover = cover;
    }
    scene.background = background.shown === null || background.shown instanceof Object3D ? GREY : background.shown;
    scene.backgroundBlurriness = background.blur;
    scene.backgroundIntensity = background.intensity;
    scene.backgroundRotation.set(0, background.rotation, 0);

    scene.environment = light?.image ?? null;
    scene.environmentIntensity = light?.intensity ?? 1;
    scene.environmentRotation.set(0, light?.rotation ?? 0, 0);

    scene.fog = fog;
  }

  /**
   * What will be drawn once `scene`, built and not started, is up: in the active
   * one's place with `active`, else beside it. Nothing drawn now is another for it.
   */
  drawnIn(scene: LoadedScene, active: boolean): Surroundings {
    const order = this.order(active ? scene : this.active, scene);
    return surroundings(
      this.first(this.background, order)?.value ?? null,
      this.first(this.environment, order)?.value ?? null,
      this.first(this.fog, order)?.value ?? null,
    );
  }

  /**
   * Two of one scene, said once it has started: nothing on the screen shows it.
   * One of a scene laid over another's is no fault, drawn or not.
   */
  diagnose(): readonly string[] {
    return [
      ...this.rivals('one background', this.background),
      ...this.rivals('one environment light', this.environment),
      ...this.rivals('one fog', this.fog),
    ];
  }

  private rivals<T>(one: string, slot: SceneSlot<T>): readonly string[] {
    return this.ranked(slot, this.order(this.active)).flatMap((claims) => {
      const [first, ...others] = claims.flatMap(({ at }) => this.nameAt(at) ?? []).map((name) => `"${name}"`);
      return others.length === 0 ? [] : [`A scene draws ${one}, the first in its Hierarchy: ${first}, not ${others.join(', ')}.`];
    });
  }

  private nameAt(at: Object3D): string | undefined {
    const id = resolveEntityId(at);
    return id === undefined ? undefined : this.document?.entities.get(id)?.name;
  }

  /** The scenes that are up, and `coming` as if it were: `first`'s claims before the others', and without the active one where another takes its place. */
  private order(first: LoadedScene | null, coming: LoadedScene | null = null): readonly LoadedScene[] {
    const up = this.scenes.filter((scene) => scene.started || scene === coming);
    return [...up.filter((scene) => scene === first), ...up.filter((scene) => scene !== first && scene !== this.active)];
  }

  /** The claim of `slot` that is drawn where those are up. */
  private first<T>(slot: SceneSlot<T>, order: readonly LoadedScene[]): Claim<T> | null {
    return this.ranked(slot, order).flat()[0] ?? null;
  }

  /** Those of each scene of `order`, as its Hierarchy lists their entities. */
  private ranked<T>(slot: SceneSlot<T>, order: readonly LoadedScene[]): readonly (readonly Claim<T>[])[] {
    return slot.counted(order).map((claims, place) => {
      const scene = order[place];
      // One that has not started holds its entities in a document of its own.
      const document = scene === undefined || scene.started ? this.document : scene.document;
      // One claim, nearly always, and then nothing is walked.
      return claims.length < 2 || document === null ? claims : inHierarchy(claims, document);
    });
  }
}

function surroundings(background: Backdrop | null, environment: EnvironmentLight | null, fog: Fog | FogExp2 | null): Surroundings {
  const from = environment?.from === 'background' ? background?.casts?.() : environment?.from;
  const light = environment && from ? { ...from, intensity: environment.intensity } : null;
  return { background: background ?? NOTHING_BEHIND, light, fog };
}
