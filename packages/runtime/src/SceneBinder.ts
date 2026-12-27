import {
  componentAssets,
  componentEntities,
  componentsOf,
  documentsOf,
  isEntityId,
  materialKind,
  takeOut,
  type AssetId,
  type ComponentDoc,
  type ComponentId,
  type ComponentTypeId,
  type CoreRegistries,
  type DrawingId,
  type EntityDoc,
  type EntityId,
  type Libraries,
  type Registry,
  type SettingsValues,
  type SceneDoc,
} from '@three-studio/core';
import { Group, type Intersection, type Object3D, type Renderer, type Scene } from 'three/webgpu';
import { EnvironmentBinder } from './EnvironmentBinder';
import type { AssetCache } from './assets/AssetCache';
import type { ModelShape } from './assets/modelNodes';
import type { Drawing, DrawingDefinition } from './drawings';
import { Reconciler } from './Reconciler';
import type { SystemContext, SystemDefinition } from './systems/ComponentSystem';
import { ENTITY_ID_KEY, resolveEntityId } from './systems/identity';
import { buildMaterial, drawsTexture, patchMaterial, sameTextureSlots } from './systems/material';
import { ResourceArena, SharedMaterial } from './systems/ResourceArena';
import type { StudioTime } from './time/StudioTime';
import type { CameraClaims } from './world/cameras';
import type { SunService } from './world/sun';

/**
 * Whether what a view holds still matches the document, element by element.
 *
 * Not identity of the array — there is no array in the document to compare
 * against since components moved into its tables. `componentsOf` builds a fresh
 * one per call, so comparing its identity would differ every sync and rebuild
 * the whole scene every frame. The elements still carry immer's identity, and
 * that is what this uses.
 */
function sameComponents(a: readonly ComponentDoc[], b: readonly ComponentDoc[]): boolean {
  return a.length === b.length && a.every((component, index) => component === b[index]);
}

export { ENTITY_ID_KEY } from './systems/identity';

/** Nothing names an entity; nothing was invalidated. */
const NO_ENTITIES: ReadonlySet<EntityId> = new Set();

/**
 * Projects a `SceneDoc` onto a three.js scene graph and keeps it in sync.
 *
 * The document is authoritative; every object here is derived and disposable.
 * That is what lets undo, save/load and the play-mode snapshot work without any
 * of them knowing about three.js.
 *
 * This is a **coordinator**, not the whole layer. What a component draws
 * belongs to its system (`systems/`), what it holds on the GPU belongs to the
 * arena, pairing the two against the document belongs to the `Reconciler`,
 * everything that belongs to no entity at all — the background, the lighting,
 * the sky, the fog — belongs to `EnvironmentBinder`, and what draws beside the
 * systems, reading every mesh of the scene at once, to its drawing
 * (`drawings.ts`). What is left here is what none of them can answer alone: the
 * hierarchy of containers, and when each of them is told what.
 *
 * Change detection is by object identity: immer preserves the identity of
 * anything a mutation did not touch, so a moved entity re-reads its transform
 * without rebuilding its geometry.
 */
export interface SceneBinderOptions {
  /** What it draws into: its root and what each drawing adds. */
  scene: Scene;
  /** The editor's own drawings are made with the edit view alone. */
  mode: 'edit' | 'play';
  /**
   * What the binder reads of the registries: the system that draws each type
   * and what draws beside them, from which each binder builds its own, and the
   * order of the types.
   *
   * The core's registries and those two, rather than the runtime's registries
   * by name: those name the behaviours, whose context holds a binder, and the
   * binder naming them back would close an import cycle. A window's or a page's
   * runtime registries are this, whole.
   */
  registries: CoreRegistries & {
    readonly systems: Registry<ComponentTypeId, SystemDefinition>;
    readonly drawings: Registry<DrawingId, DrawingDefinition>;
  };
  /**
   * The project's loaded files, shared by every world the window draws: the
   * edit view's binder and Play's hold the same model once. Held through, and
   * never freed here — the cache is its maker's, and so is its frame.
   */
  assets: AssetCache;
  /**
   * The project's settings, whole, which each system and drawing reads by
   * handle: a setting another reader adds is not a new parameter threaded
   * through every call site. Required, because a default here would be a second
   * answer to a question the project has already answered, and that is what put
   * a shadow map of 4096 in the viewport and one of 2048 in the game.
   */
  settings: SettingsValues;
  /**
   * The project's documents by kind, its shared materials among them.
   *
   * Here rather than pushed in afterwards because a mesh is built
   * synchronously: a table that arrives after the first sync arrives after
   * every linked material has already fallen back to its embedded copy, which
   * is what play mode did until it was passed one.
   */
  libraries?: Libraries | undefined;
  /**
   * The device an analytic sky is captured on.
   *
   * Read once, into `EnvironmentBinder`, where it is `readonly`: the device has
   * to be in hand before the environment is built, and that is now a property
   * of the constructor rather than an order to remember. See constraint 2 on
   * `bindScene`.
   */
  renderer?: Renderer | null | undefined;
  /**
   * Who the view is drawn through: a camera component claims it as it mounts.
   * Its world's, handed in; a binder no world draws through, the edit view's,
   * is handed claims of its own that nothing reads.
   */
  cameras: CameraClaims;
  /**
   * Where what shades itself takes its light from: each light provides its own
   * as it mounts, the environment the sky's. Its world's, handed in.
   */
  sun: SunService;
  /**
   * The window's clock, which every node material and every system reads: made
   * by whoever owns the window's loop and handed in, never reached for, so two
   * worlds of one window read one time and a test drives the clock it hands in.
   */
  time: StudioTime;
  /**
   * Told when an object a system loaded lands on its entity, after the sync
   * that mounted it — a model. A running world has its next pass go over that
   * entity, so that what a subsystem built from the entity's objects, a mesh
   * collider, is built again from what landed.
   */
  landed?: ((entityId: EntityId) => void) | undefined;
  /**
   * Where a top-level entity hangs: its scene's root, in a running world that
   * holds several scenes, each under a root of its own, hidden until it starts.
   * Absent, or answering nothing, the binder's own root, as in the edit view.
   */
  rootOf?: ((entityId: EntityId) => Object3D | undefined) | undefined;
}

/**
 * Builds a binder and draws a document with it, in the order that works.
 *
 * The order is the reason this exists, and it is two constraints rather than a
 * preference. Each was paid for once:
 *
 * 1. **Libraries before the first sync.** A mesh is built synchronously, so a
 *    material table handed over later is handed over after every linked
 *    material has already fallen back to its embedded copy — silently, and
 *    looking merely wrong rather than broken.
 * 2. **Renderer before the environment.** Capturing an analytic sky into a
 *    cubemap is six draw calls, so the device has to be in hand before the
 *    environment is built and not merely before the first frame is drawn.
 *
 * The sky's sun is read at the start of each sync, before any entity: a water
 * lit by the sky reads it as it mounts.
 *
 * Written down here rather than left as the order of four statements in
 * `World`'s constructor, because it is a constraint on *this* class's methods:
 * a reader of `SceneBinder` should not have to find a caller to learn which of
 * its methods may not be called first.
 */
export function bindScene(doc: SceneDoc, options: SceneBinderOptions): SceneBinder {
  const binder = new SceneBinder(options);
  binder.sync(doc);
  binder.syncEnvironment(doc);
  return binder;
}

export class SceneBinder {
  /** What the entities hang from, in the scene it was given. */
  readonly root = new Group();

  /** For the order an entity's components are read in, which is the one their types declare. */
  private readonly registries: CoreRegistries;
  private readonly reconciler: Reconciler;
  private readonly arena = new ResourceArena();
  /**
   * What every system and drawing is handed, for as long as this lives. Its
   * libraries alone change: see `setLibraries`.
   */
  private readonly ctx: SystemContext & { libraries: Libraries };
  /** What draws beside the systems, the lowest rank first. */
  private readonly drawings: readonly Drawing[];
  /** An entity was shown, hidden, removed or given another parent since the drawings were last told. */
  private visibilityMoved = false;
  /** Entities detached by a removal, to be re-parented from the document. */
  private readonly orphaned = new Set<EntityId>();
  /** What removals took from each parent, its list still naming it: see `detach`. */
  private readonly thinned = new Map<Object3D, Object3D[]>();
  /**
   * Which entities hold a component naming each entity, by the entity named —
   * a water lit by a light —, and what each entity's components name: kept
   * from the components each sync reads, so that a change to the one is read
   * again by the other (`rereadNamers`). Its own change only: a light turned by
   * turning its parent changed nothing the document says of the light, and a
   * water lit by it is lit as it was.
   */
  private readonly namers = new Map<EntityId, Set<EntityId>>();
  private readonly named = new Map<EntityId, readonly EntityId[]>();
  /** The namers one sync reads again, gathered once each. */
  private readonly rereading = new Set<EntityId>();

  private readonly rootOf: ((entityId: EntityId) => Object3D | undefined) | undefined;

  constructor(options: SceneBinderOptions) {
    const { scene, registries, renderer = null, assets, settings, time, cameras, sun } = options;
    this.root.name = 'SceneRoot';
    // It never moves, and composed at each walk it would have three walk again everything it holds.
    this.root.matrixAutoUpdate = false;
    scene.add(this.root);
    this.rootOf = options.rootOf;
    this.registries = registries;
    this.reconciler = new Reconciler(registries.systems);
    this.ctx = {
      scene,
      root: this.root,
      renderer,
      assets,
      libraries: options.libraries ?? new Map(),
      settings,
      time,
      cameras,
      sun,
      arena: this.arena,
      attach: (entityId, handle, object) => {
        const taken = this.reconciler.attachLate(entityId, handle, object);
        if (taken) options.landed?.(entityId);
        return taken;
      },
    };
    // Given the arena rather than one of its own: what it lets go of has to
    // land in the same retire queue the systems use. See `ResourceArena`.
    this.environment = new EnvironmentBinder(assets, this.arena, renderer, sun);
    this.drawings = [...registries.drawings.values()]
      .filter(({ only }) => only === undefined || only === options.mode)
      .map((definition) => definition.create(this.ctx));
  }

  /** What the systems and the drawings are handed. */
  get context(): SystemContext {
    return this.ctx;
  }

  /**
   * Hands over the project's documents as they are now, and tells the drawings
   * of each kind that changed.
   *
   * Pushed in rather than fetched per reference because a mesh is built
   * synchronously — an awaited material would leave it untextured for a frame.
   * Every mesh bound to a material asset is invalidated, which is what makes one
   * edit to a shared material reach all of its users.
   *
   * @returns The entity ids whose bindings this invalidated, so the caller can
   *   sync exactly those. Handing back `undefined` — "reconcile everything" —
   *   was costing a full pass over the scene per material tint.
   */
  setLibraries(libraries: Libraries): ReadonlySet<EntityId> {
    const before = this.ctx.libraries;
    this.ctx.libraries = libraries;
    for (const kind of new Set([...before.keys(), ...libraries.keys()])) {
      if (before.get(kind)?.documents === libraries.get(kind)?.documents) continue;
      for (const drawing of this.drawings) drawing.libraryChanged?.(kind);
    }

    const previous = documentsOf(before, materialKind);
    const materials = documentsOf(libraries, materialKind);
    if (previous === materials) return NO_ENTITIES;

    /*
     * Reconciled here, once per asset.
     *
     * Each mesh used to do this for itself inside `buildMaterialFor`, holding
     * its own stale `previous`. So for N meshes on one asset, N of them took the
     * "the definition changed" branch and each called `SharedPool.replace`, which
     * unconditionally frees whatever the key currently holds: mesh 1 built M2 and
     * retired M1, mesh 2 saw a stale previous too, built M3 and retired **M2** —
     * the material mesh 1 had just adopted. Meshes 1..N-1 ended up holding
     * materials already in the retire queue, and the batch held the very first
     * one freed. That is the `setIndexBuffer: parameter 1 is not of type
     * GPUBuffer` class of failure, reached through another door.
     *
     * One pass, one decision per asset. It also turns N pipeline compilations
     * into one, which was the entire point of pooling them.
     */
    for (const [assetId, definition] of materials) {
      const shared = this.arena.peekMaterial(assetId);
      // Not in the pool yet: nothing is using it, and the first mesh that does
      // will build it.
      if (!shared) continue;

      const drawn = previous.get(assetId);
      if (drawn === definition) continue;

      if (drawn !== undefined && sameTextureSlots(drawn, definition)) {
        // Uniforms only: patched in place, so every mesh naming this asset
        // follows without a single rebuild.
        patchMaterial(shared.material, shared.textures, definition);
      } else {
        // A slot changed, and a node material with a different texture slot is
        // a different shader pipeline. Replaced once, here.
        this.arena.replaceMaterial(assetId, new SharedMaterial(buildMaterial(definition, this.ctx.assets)));
      }
    }

    // Still invalidated, so each mesh re-reads the material the pool now holds —
    // but by `peek`, never by rebuilding.
    const invalidated = this.reconciler.entitiesUsingMaterialAssets();
    for (const id of invalidated) {
      const view = this.reconciler.view(id);
      // `[]` never matches, so the next sync reconciles this entity.
      if (view) view.components = [];
    }
    return invalidated;
  }

  /**
   * Builds again what `assetIds` loaded, once the asset cache has forgotten
   * them — their settings were applied: each mounted component naming one is
   * dropped and mounted again, its system taking new holds; each pooled
   * material drawing one as a texture is built again, as a change of slot is,
   * and its meshes read it at the next sync; a sky or a light made of one is
   * taken again, once it has landed.
   *
   * @returns The entities to sync: what was mounted again, and the meshes of
   *   a material built again.
   */
  remountNaming(assetIds: ReadonlySet<AssetId>): ReadonlySet<EntityId> {
    for (const drawing of this.drawings) drawing.reloaded?.(assetIds);
    this.environment.remountNaming(assetIds);

    const touched = new Set<EntityId>();
    let rebuilt = false;
    for (const [assetId, definition] of documentsOf(this.ctx.libraries, materialKind)) {
      if (this.arena.peekMaterial(assetId) === undefined) continue;
      if (![...assetIds].some((id) => drawsTexture(definition, id))) continue;
      this.arena.replaceMaterial(assetId, new SharedMaterial(buildMaterial(definition, this.ctx.assets)));
      rebuilt = true;
    }
    if (rebuilt) {
      for (const id of this.reconciler.entitiesUsingMaterialAssets()) {
        const view = this.reconciler.view(id);
        // `[]` never matches, so the next sync reconciles this entity.
        if (view) view.components = [];
        touched.add(id);
      }
    }

    for (const [entityId, view] of this.reconciler.all()) {
      // A snapshot: a component mounted again is filed again under its id.
      for (const [componentId, { doc }] of [...view.mounted]) {
        if (!componentAssets(this.registries, doc).some((id) => id !== null && assetIds.has(id))) continue;
        this.reconciler.remount(entityId, componentId, this.ctx);
        touched.add(entityId);
      }
    }
    return touched;
  }

  /**
   * Frees what the previous frame let go of. Call once per rendered frame.
   *
   * The queue now lives in the arena. This used to hang off `sync`,
   * whose comment claimed the queue was "a frame old now" — true only if syncs
   * come one per frame, and two paths break that in opposite directions.
   *
   * The asset cache's frame is not begun here: the cache is the window's, and
   * the edit view's binder and Play's each begin a frame of their own.
   */
  beginFrame(): void {
    this.arena.flush();
  }

  /**
   * @param dirty Entity ids to re-read. `undefined` forces a full reconcile
   *   (initial load, undo of a structural change).
   */
  sync(scene: SceneDoc, dirty?: ReadonlySet<EntityId>): void {
    const ids = dirty ?? new Set([...scene.entities.keys(), ...this.reconciler.all().keys()]);
    this.draw(scene, ids);
    for (const drawing of this.drawings) drawing.afterSync?.(scene);
  }

  /**
   * `sync` for `ids` alone, what follows the document as a whole left as it is:
   * a running world draws a spawn at its call, and a scene that builds hidden
   * from that scene's own document.
   */
  draw(scene: SceneDoc, ids: ReadonlySet<EntityId>): void {
    for (const drawing of this.drawings) drawing.beforeSync?.(scene);
    // Before the entities: a water lit by the sky reads its sun as it mounts.
    this.environment.readSky(scene.environment);

    for (const id of ids) {
      const entity = scene.entities.get(id);
      if (!entity) {
        this.removeEntity(id);
        continue;
      }
      this.syncEntity(entity, componentsOf(this.registries, scene, id));
    }

    for (const [parent, gone] of this.thinned) takeOut(parent.children, gone);
    this.thinned.clear();

    // Parenting is resolved after every entity exists, so an entity created
    // before its parent in the same batch still lands in the right place.
    for (const id of ids) {
      const entity = scene.entities.get(id);
      if (entity) this.attachToParent(entity);
    }

    // And whatever a removal detached along the way, whether or not this sync
    // was told those entities were dirty.
    for (const id of this.orphaned) {
      const entity = scene.entities.get(id);
      if (entity) this.attachToParent(entity);
    }
    this.orphaned.clear();

    // After the entities and their parents, so that what is read is where it
    // is now.
    this.rereadNamers(ids);

    if (this.visibilityMoved) this.visibilityChanged();
  }

  /**
   * Tells the drawings that what is shown changed: here for its entities, and by
   * its world for what is above them all, a scene's root shown as it starts.
   */
  visibilityChanged(): void {
    this.visibilityMoved = false;
    for (const drawing of this.drawings) drawing.visibilityChanged?.();
  }

  /**
   * Has each drawing bring itself to where the world's walk has just put
   * everything: before every draw, and an indexed loop, which makes nothing.
   */
  prepareDraw(): void {
    for (let i = 0; i < this.drawings.length; i += 1) this.drawings[i]?.renderPrep?.();
  }

  /** What a ray hit: the object a drawing says it drew there — a batch's member —, else the one hit. */
  objectAt(hit: Intersection): Object3D {
    for (const drawing of this.drawings) {
      const object = drawing.objectAt?.(hit);
      if (object !== undefined) return object;
    }
    return hit.object;
  }

  /**
   * The entities whose components name `entityId` — the waters lit by a light —,
   * as the last sync read them.
   */
  namersOf(entityId: EntityId): ReadonlySet<EntityId> {
    return this.namers.get(entityId) ?? NO_ENTITIES;
  }

  /**
   * Hands back as it is each drawn component naming an entity in `changed`: a
   * water reads its light's sun when it is built or patched, and a light that
   * turned, changed colour, went or came back changed nothing of the water's.
   * Within one sync too: a scene read from its file holds its entities by id,
   * and a water whose id sorts first is built before its light is there to
   * answer.
   */
  private rereadNamers(changed: ReadonlySet<EntityId>): void {
    for (const id of changed) {
      for (const namer of this.namers.get(id) ?? NO_ENTITIES) this.rereading.add(namer);
    }
    if (this.rereading.size === 0) return;

    for (const namer of this.rereading) {
      // A snapshot: a component its system remounts is filed again under its id.
      const mounted = [...(this.reconciler.view(namer)?.mounted ?? [])];
      for (const [componentId, { doc }] of mounted) {
        const names = componentEntities(this.registries, doc);
        if (!names.some((named) => named !== null && changed.has(named))) continue;
        this.reconciler.reread(namer, componentId, this.ctx);
      }
    }
    this.rereading.clear();
  }

  /**
   * Files what `entityId`'s components name, in place of what they named: of
   * every type, drawn or not, so that a running world can hand them to its
   * subsystems as the binder hands its own to their systems.
   */
  private index(entityId: EntityId, components: readonly ComponentDoc[]): void {
    for (const named of this.named.get(entityId) ?? []) {
      const namers = this.namers.get(named);
      namers?.delete(entityId);
      if (namers?.size === 0) this.namers.delete(named);
    }

    const names: EntityId[] = [];
    for (const component of components) {
      for (const named of componentEntities(this.registries, component)) {
        if (named !== null && !names.includes(named)) names.push(named);
      }
    }
    if (names.length === 0) {
      this.named.delete(entityId);
      return;
    }
    this.named.set(entityId, names);
    for (const named of names) {
      const namers = this.namers.get(named);
      if (namers) namers.add(entityId);
      else this.namers.set(named, new Set([entityId]));
    }
  }

  /**
   * The background, the lighting, the sky and the fog — none of which is an
   * entity, and all of which used to be here.
   *
   * Its own class rather than a region of this one: it shares the model cache
   * and the retire queue with the projection and nothing else, and it holds a
   * `Scene` where the projection holds a document. Declared as `readonly` so
   * that "one binder, one scene" stays a property of both.
   */
  private readonly environment: EnvironmentBinder;

  /**
   * @param doc Only its `environment` is read; the whole document is taken so
   *   that the call reads the same as `sync` at the site that pairs them.
   */
  syncEnvironment(doc: SceneDoc): void {
    this.environment.sync(this.ctx.scene, doc.environment);
  }

  getObject(entityId: EntityId): Object3D | undefined {
    return this.reconciler.view(entityId)?.container;
  }

  /**
   * The objects one component built, so an editor overlay can annotate them.
   *
   * Nothing else may hold on to what comes back: a system answering `'remount'`
   * replaces its objects, and the identity of this array's first element is
   * exactly how a caller notices.
   */
  objectsFor(entityId: EntityId, componentId: ComponentId): readonly Object3D[] {
    return this.reconciler.objectsOf(entityId, componentId);
  }

  /**
   * The object carrying an entity's world transform, for a component that built
   * nothing to hang an annotation on.
   *
   * An audio source is the case: it holds a voice, not an `Object3D`, so
   * `objectsFor` answers empty and an overlay that only knows how to anchor on
   * what a system built has nowhere to draw. The container is the honest anchor
   * — it is where the entity *is* — and its identity is stable for as long as
   * the entity exists, which keeps the overlay's "rebuild when the source
   * changes" rule working unchanged.
   */
  containerFor(entityId: EntityId): Object3D | undefined {
    return this.reconciler.peekContainer(entityId);
  }

  /** Walks up from a raycast hit to the entity that owns it. */
  static resolveEntityId(object: Object3D | null): EntityId | undefined {
    return resolveEntityId(object);
  }

  /**
   * The nodes a model file turned out to have, as plain data.
   *
   * Here rather than as a load of its own in the editor, and the reason is
   * correctness before convenience: the paths this hands back are indices into
   * the tree **as the import settings dress it**, which is what
   * `ModelSystem` will resolve them against. A second, undressed load would
   * produce paths that point at different nodes — and the failure would be an
   * unpacked model whose pieces are the wrong pieces, which reads as a corrupt
   * file rather than as a mismatch.
   */
  modelShape(assetId: AssetId): Promise<ModelShape> {
    return this.ctx.assets.modelShape(assetId);
  }

  /** What the systems find wrong with the scene they drew, in the order their types were registered. */
  diagnose(): readonly string[] {
    return this.reconciler.diagnose();
  }

  /**
   * Resolves once no glTF is still loading.
   *
   * Physics is built from the objects the binder made, and a model arrives
   * after `sync` returns. Building before that gave an imported level a
   * collider derived from an empty group — a 3cm box the player fell straight
   * past. Rejections are already handled at the load site, so this settles
   * whether the models arrived or not: a broken asset must not hang play mode.
   */
  async whenLoaded(): Promise<void> {
    await this.reconciler.whenLoaded();
  }

  dispose(): void {
    // The systems first, which give the drawings back what they put there.
    this.reconciler.clear(this.ctx);
    for (const drawing of [...this.drawings].reverse()) drawing.dispose();
    this.environment.dispose();
    // Belt to the braces: every system released its share above, so the pools
    // are already empty unless a count went wrong — and everything up to here
    // retires rather than frees. Nothing is rendering any more, so there is
    // nothing left to wait for.
    this.arena.disposeAll();
    // Every hold this scene took has been given back by now, the texture holds
    // the arena just freed included. What nothing else holds, the cache frees
    // at the window's next frame, or keeps within its budget.
    this.root.clear();
  }

  /** Distinct pooled resources, for tests and for the stats overlay. */
  get poolSizes(): { geometries: number; materials: number } {
    return this.arena.sizes;
  }

  /**
   * Brings one entity in line with the document: its objects, its name, its
   * visibility and its transform.
   *
   * The component list is compared **element by element**. There is no array in
   * the document to compare by identity since components moved into its tables
   * — `componentsOf` builds a fresh one per call — but immer still preserves the
   * identity of every component it did not touch, so this is exactly as precise
   * as the old check.
   *
   * The name, the visibility and the transform are written when the document
   * changed them since they were last written, and not because the object
   * differs: in Play a script hides or moves its own object, and a component put
   * on its entity must not show it again or put it back.
   */
  private syncEntity(entity: EntityDoc, components: readonly ComponentDoc[]): void {
    const container = this.reconciler.containerFor(entity.id);
    const view = this.reconciler.view(entity.id);
    if (!view) return;

    if (!sameComponents(view.components, components)) {
      this.reconciler.reconcile(entity.id, components, this.ctx);
      this.index(entity.id, components);
    }

    if (view.name !== entity.name) {
      container.name = entity.name;
      view.name = entity.name;
    }
    if (view.visible !== entity.visible) {
      view.visible = entity.visible;
      if (container.visible !== entity.visible) {
        container.visible = entity.visible;
        this.visibilityMoved = true;
      }
    }

    if (view.transform !== entity.transform) {
      const { position, rotation, scale } = entity.transform;
      container.position.set(...position);
      container.rotation.set(...rotation);
      container.scale.set(...scale);
      view.transform = entity.transform;
    }
  }

  private attachToParent(entity: EntityDoc): void {
    const view = this.reconciler.view(entity.id);
    if (!view) return;

    let parent: Object3D = this.root;
    if (entity.parent === null) {
      parent = this.rootOf?.(entity.id) ?? this.root;
    } else {
      const bound = this.reconciler.view(entity.parent)?.container;
      if (bound) {
        parent = bound;
      } else if (import.meta.env?.DEV) {
        // This is an impossible state: the tree layer refuses an edge to an
        // entity the document does not hold. Falling back to the root in silence
        // is exactly what hid it for months — an object visible and clickable in
        // the viewport and present in no branch of the hierarchy.
        console.warn(
          `[binder] "${entity.id}" names parent "${entity.parent}", which has no view; attached to the root.`,
        );
      }
    }
    if (view.container.parent === parent) return;
    // Under another parent it may be hidden where it was shown. A new entity's
    // systems have just said that it is there.
    if (view.container.parent !== null) this.visibilityMoved = true;
    parent.add(view.container);
  }

  /**
   * Drops an entity the document no longer holds.
   *
   * Children are left where the document puts them, not moved here. Reparenting
   * a survivor onto the root was a decision about the three graph that the
   * document never made — and it outlives the sync, so the object stayed at the
   * root until something else touched it. Detaching the container is enough;
   * `attachToParent` re-reads the document for whatever is still in it.
   */
  private removeEntity(id: EntityId): void {
    const view = this.reconciler.view(id);
    if (!view) return;

    this.index(id, []);
    this.visibilityMoved = true;

    for (const child of view.container.children) {
      const owner: unknown = child.userData[ENTITY_ID_KEY];
      // Noted, because a detached child whose own entity is not in this sync's
      // dirty set would be reattached by nothing and simply vanish.
      if (isEntityId(owner) && owner !== id) {
        this.detach(child);
        this.orphaned.add(owner);
      }
    }

    // The late arrival is now the reconciler's: a model that lands after this drops on the
    // floor, because the handle it was mounted under is no longer mounted.
    this.reconciler.remove(id, this.ctx);
    this.detach(view.container);
  }

  /**
   * Takes a container from its parent, whose list `draw` rids at once of all
   * that left it: three's `remove` searches and splices it for each.
   */
  private detach(container: Object3D): void {
    const { parent } = container;
    if (parent === null) return;
    const gone = this.thinned.get(parent);
    if (gone) gone.push(container);
    else this.thinned.set(parent, [container]);
    container.parent = null;
  }
}
