import type {
  ComponentDoc,
  ComponentOfType,
  ComponentType,
  EntityId,
  Libraries,
  SettingsValues,
} from '@three-studio/core';
import type { Group, Object3D, Renderer, Scene } from 'three/webgpu';
import type { AssetCache } from '../assets/AssetCache';
import type { StudioTime } from '../time/StudioTime';
import type { CameraClaims } from '../world/cameras';
import type { SceneSlots } from '../world/slots';
import type { ResourceArena } from './ResourceArena';

/*
 * One class per component type that has something to draw.
 *
 * These are on the *view* side and not in the hierarchy, and the reason is
 * the one the schema opens with: the document is authoritative and three.js is a
 * derived view. A hierarchy made of objects wrapping `Object3D` cannot be
 * serialised without three, cannot be snapshotted for play mode, and leaves
 * prefab expansion — which produces entities the document does not hold —
 * nowhere to live.
 *
 * What the form buys beyond the split is the **`patch` against `'remount'`
 * contract**. Before it the decision was taken case by case, in three different
 * places, and nobody had noticed they disagreed: materials were patched in
 * place, lights and cameras too, and a mesh had its own rules for reusing a
 * geometry. Now each system has to answer the question out loud.
 */

/** What a system hands back. The only part of it the reconciler reads. */
export interface SystemHandle {
  /** What this component contributes to its entity's container. */
  readonly objects: readonly Object3D[];
}

/**
 * What every system and every drawing of a world may reach, and nothing that
 * belongs to one of them: what a feature gives the others is read by its
 * accessor, `batchesOf(ctx)`, and a new feature adds no line here.
 *
 * One per world, for as long as the world lives: an accessor finds what it
 * gives by it.
 */
export interface SystemContext {
  /** What is drawn. A drawing hangs there what belongs to no entity. */
  readonly scene: Scene;
  /** What the world's entities hang from, at the origin and never moved. */
  readonly root: Group;
  /** The device, for what draws ahead of the frame, as a sky does its cubemap; `null` where there is none, as in a test. */
  readonly renderer: Renderer | null;
  /**
   * The project's loaded files. A system holds what it draws — a model, an
   * image — and gives it back when it stops; the cache alone frees.
   */
  readonly assets: AssetCache;
  /** The project's documents by kind, as they are now: a kind's handle reads its own (`documentsOf`). */
  readonly libraries: Libraries;
  /** The project's settings, each read by its handle. */
  readonly settings: SettingsValues;
  /**
   * The one clock. A system that animates reads `time.elapsed` here rather than
   * three's global node, so what it draws obeys Pause and the timescale like
   * everything else — see `time/StudioTime`.
   */
  readonly time: StudioTime;
  /**
   * Who the view is drawn through, which a camera claims as it mounts and gives
   * back as it goes: the world's, so the world never asks the scene which
   * camera it holds.
   */
  readonly cameras: CameraClaims;
  /** What is behind the world, the image that lights it and its fog, claimed the same way: a world draws one of each. */
  readonly slots: SceneSlots;
  /** What the world's builds share, and what is freed once the frame in flight is over. */
  readonly arena: ResourceArena;
  /**
   * Adds an object that only exists now, after the mount that asked for it.
   *
   * glTF loading is asynchronous, so a model arrives one or more frames late —
   * and by then its entity may have been edited, deleted, or rebuilt under the
   * same id. The caller checks that `handle` is still the one mounted there and
   * drops the object otherwise. It is a check the systems cannot
   * make for themselves: only the reconciler knows what is currently mounted.
   *
   * @returns Whether it was taken. `false` means the arrival is stale and the
   *   system should forget it rather than hold an object nothing draws.
   */
  attach(entityId: EntityId, handle: SystemHandle, object: Object3D): boolean;
}

/**
 * A class rather than a factory, unlike a behaviour: a system owns GPU
 * resources through the arena and has a lifetime tied to the binder that made
 * it, and this repo has one rule for that — a class owns a resource with a
 * lifetime, a free function does not.
 *
 * That is why its definition below holds a **factory of systems** where a
 * behaviour's definition holds a factory of behaviours. It is the same seam;
 * what comes out of it is built once per reconciler rather than shared.
 */
export abstract class ComponentSystem<T extends ComponentDoc, H extends SystemHandle> {
  /** Builds what this component draws. Called once, on first sight. */
  abstract mount(entityId: EntityId, component: T, ctx: SystemContext): H;

  /**
   * Writes a new definition onto what is already there.
   *
   * `'remount'` when it cannot be done in place — a light of a different `kind`
   * is a different class, a camera of a different projection likewise. Say it
   * rather than rebuilding quietly: the object being kept is what holds a shadow
   * map, and the caller is what frees the one being replaced.
   */
  abstract patch(handle: H, previous: T, next: T, ctx: SystemContext): H | 'remount';

  /** Gives back everything the handle holds. The objects are detached by the caller. */
  abstract unmount(handle: H, ctx: SystemContext): void;

  /*
   * The three capabilities below, and no fourth "in case".
   *
   * Two replace a place that named a type: `whenLoaded` a walk in
   * `Reconciler`, the one file written to know about no type in particular,
   * that asked `doc.type === 'model'` and cast the handle it found; `diagnose`
   * the world's own checks, which asked the document for its cameras and its
   * lights.
   *
   * **Optional, and declaring one is what claims it**: a system that does not
   * implement `whenLoaded` does not load, which is what the reconciler waits on.
   */

  /**
   * Takes again what the component loaded, which the asset cache has forgotten:
   * its file or its settings changed. Without it, the component is unmounted and
   * mounted again: nothing is drawn of it until its file has landed, which for a
   * sky is a flash of the whole view.
   */
  reload?(handle: H, ctx: SystemContext): void;

  /** Resolves once everything this system has in flight has landed or failed. */
  whenLoaded?(): Promise<void>;

  /**
   * What is wrong with the scene this system drew, said once when a world in
   * Play has been built: the camera system's two main cameras, the light
   * system's scene with no light. Never asked of the edit view.
   */
  diagnose?(): readonly string[];
}

// ------------------------------------------------------------- the definition

/**
 * A system with its type parameters erased, so one registry can hold all six.
 *
 * `ComponentSystem<MeshComponent, …>` is not, strictly, a
 * `ComponentSystem<ComponentDoc, …>` — a method taking a mesh is not one taking
 * any component. TypeScript compares a method's parameters both ways, so it
 * passes for one without a cast, and the guarantee that makes that sound is the
 * registry's own key: a system is only ever handed a component of the type it
 * is filed under. `defineSystem` is where that key and that system meet, and
 * its signature is what ties the two together: a factory building a system
 * written against another type does not compile.
 *
 * The members above are methods for that reason. Written as arrow-typed
 * properties they would be compared one way only, and every definition would
 * stop compiling, loudly.
 */
export type AnySystem = ComponentSystem<ComponentDoc, SystemHandle>;

/** The system that draws a component type: what the runtime's activation registers. */
export interface SystemDefinition {
  readonly id: ComponentType;
  /**
   * A new system, per reconciler and not shared: a system holds what it built,
   * and two reconcilers are two scenes.
   */
  create(): AnySystem;
}

/**
 * The definition of the system that draws `id`.
 *
 * A type that has something to show has one, in its module's runtime part, and
 * nothing in the reconciler learns that it exists: the part's activation
 * registers it, and each reconciler builds one from the registry.
 */
export function defineSystem<T extends ComponentType, H extends SystemHandle>(
  id: T,
  create: () => ComponentSystem<ComponentOfType<T>, H>,
): SystemDefinition {
  return { id, create };
}
