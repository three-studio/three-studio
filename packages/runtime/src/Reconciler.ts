import type {
  ComponentDoc,
  ComponentId,
  ComponentType,
  ComponentTypeId,
  EntityDoc,
  EntityId,
  Registry,
} from '@three-studio/core';
import type { Object3D } from 'three/webgpu';
import { EntityObject } from './EntityObject';
import type {
  AnySystem,
  BatchableHandle,
  SystemContext,
  SystemDefinition,
  SystemHandle,
} from './systems/ComponentSystem';
import { ENTITY_ID_KEY } from './systems/identity';

/*
 * Mounts, patches and unmounts, one entity at a time.
 *
 * It knows nothing about any component type: it pairs what is mounted against
 * what the document now holds, **by component id**, and hands each pair to the
 * system that claims its type. Adding a renderable type is a folder under
 * `components/`, and this file does not change.
 *
 * The pairing key is the id every component carries, which is also the key it
 * is stored under. Before it, builds were keyed by *position* in an array, so
 * removing a component paired a cube's build with a sphere's definition — the
 * geometry key no longer matched, both were rebuilt, and the churn forced the
 * batch holding them to be rebuilt too.
 */

/** One mounted component: which system owns it, and what it handed back. */
interface Mounted {
  system: AnySystem;
  handle: SystemHandle;
  /** The definition the handle was last built or patched against. */
  doc: ComponentDoc;
}

/** Everything one entity has in the three graph. */
export interface EntityView {
  /** Carries the entity transform; every component object is its child. */
  container: EntityObject;
  /** By component id, so a removal cannot slide the others along. */
  mounted: Map<ComponentId, Mounted>;
  /** The document's components as of the last sync, compared element by element. */
  components: readonly ComponentDoc[];
  /** `null` until the first sync, so a new view always applies its transform. */
  transform: EntityDoc['transform'] | null;
  /** The name and visibility last applied, `null` until the first sync: each written when the document changes it. */
  name: string | null;
  visible: boolean | null;
}

export class Reconciler {
  private readonly views = new Map<EntityId, EntityView>();

  /**
   * One system per type that draws, built for this reconciler alone.
   *
   * A `switch` returning `null` for nine of eleven used to stand here; a table
   * of five `new XSystem()` replaced it, and this replaces that. The names are
   * gone: each type's system is defined in `components/<type>/` and arrives
   * through the registry, and the only thing this file still knows is that
   * some types have a system and most do not.
   */
  private readonly systems: ReadonlyMap<ComponentType, AnySystem>;

  /**
   * Takes the systems registry rather than the runtime's registries whole,
   * which name the behaviours: a behaviour's context holds the binder that owns
   * this, so naming them here would close an import cycle through the binder.
   */
  constructor(systems: Registry<ComponentTypeId, SystemDefinition>) {
    this.systems = new Map(systems.values().map((system) => [system.id, system.create()]));
  }

  view(entityId: EntityId): EntityView | undefined {
    return this.views.get(entityId);
  }

  all(): ReadonlyMap<EntityId, EntityView> {
    return this.views;
  }

  /**
   * What one component contributed to the graph, by its own id.
   *
   * The per-component sibling of `view()`, and it exists for the editor's
   * overlay: a `CameraHelper` needs *the* camera `CameraSystem` built, and a
   * light helper needs *the* light — which is a different class per `kind`, so
   * a `children.find(instanceof …)` over the entity's container does not
   * generalise. It also misses one of two components of the same type on an
   * entity.
   *
   * Empty rather than absent for anything unmounted, so a caller polling every
   * frame does not have to tell "no such entity" from "nothing built yet".
   */
  objectsOf(entityId: EntityId, componentId: ComponentId): readonly Object3D[] {
    return this.views.get(entityId)?.mounted.get(componentId)?.handle.objects ?? [];
  }

  /**
   * The container an entity already has, or nothing.
   *
   * The read-only half of `containerFor`, which **creates**. An editor overlay
   * asking "where is this entity" every frame must not be the thing that brings
   * a view into existence — that would mount a container for an id the document
   * has already dropped, and nothing would ever take it down again.
   */
  peekContainer(entityId: EntityId): EntityObject | undefined {
    return this.views.get(entityId)?.container;
  }

  /** The container an entity's objects hang under, made on first sight. */
  containerFor(entityId: EntityId): EntityObject {
    const existing = this.views.get(entityId);
    if (existing) return existing.container;

    const container = new EntityObject();
    container.userData[ENTITY_ID_KEY] = entityId;
    this.views.set(entityId, {
      container,
      mounted: new Map(),
      components: [],
      transform: null,
      name: null,
      visible: null,
    });
    return container;
  }

  /**
   * Brings one entity's objects in line with its components.
   *
   * Every part that the edit did not touch survives: a geometry, a material, a
   * shadow map. Rebuilding wholesale was costing 240ms per inspector drag on a
   * subdivided ground.
   */
  reconcile(entityId: EntityId, components: readonly ComponentDoc[], ctx: SystemContext): void {
    const view = this.views.get(entityId);
    if (!view) return;

    for (const component of components) {
      const system = this.systems.get(component.type);
      if (!system) continue;

      const mounted = view.mounted.get(component.id);
      if (mounted && mounted.system === system) {
        if (this.patchInPlace(view, mounted, component, ctx)) continue;
      } else if (mounted) {
        // Same id, different type. Only a hand-edited file does this, and the
        // alternative is patching a camera with a light's definition.
        this.drop(view, component.id, ctx);
      }

      this.mount(view, entityId, system, component, ctx);
    }

    // Whatever the document no longer holds.
    const live = new Set(components.map((component) => component.id));
    for (const id of [...view.mounted.keys()]) {
      if (!live.has(id)) this.drop(view, id, ctx);
    }

    view.components = components;
  }

  /**
   * Hands one mounted component back to its system as it is, for what it was
   * built with outside itself to be read again: the light a water is lit by,
   * which changed while the water did not.
   */
  reread(entityId: EntityId, componentId: ComponentId, ctx: SystemContext): void {
    const view = this.views.get(entityId);
    const mounted = view?.mounted.get(componentId);
    if (view === undefined || mounted === undefined) return;
    if (this.patchInPlace(view, mounted, mounted.doc, ctx)) return;
    this.mount(view, entityId, mounted.system, mounted.doc, ctx);
  }

  /**
   * Drops one mounted component and mounts it again as it is: what it loaded
   * changed under it — an asset's settings applied —, and its system takes
   * new holds, which load afresh from a cache that forgot the asset.
   */
  remount(entityId: EntityId, componentId: ComponentId, ctx: SystemContext): void {
    const view = this.views.get(entityId);
    const mounted = view?.mounted.get(componentId);
    if (view === undefined || mounted === undefined) return;
    this.drop(view, componentId, ctx);
    this.mount(view, entityId, mounted.system, mounted.doc, ctx);
  }

  /**
   * `mounted` brought to `next` by its system. `false` when the system cannot
   * write the change onto what it built — a light of a different kind, a
   * camera of a different projection, a different glTF —, and has dropped it
   * for the caller to mount again.
   */
  private patchInPlace(view: EntityView, mounted: Mounted, next: ComponentDoc, ctx: SystemContext): boolean {
    const patched = mounted.system.patch(mounted.handle, mounted.doc, next, ctx);
    if (patched === 'remount') {
      this.drop(view, next.id, ctx);
      return false;
    }
    if (patched !== mounted.handle) {
      this.detach(view, mounted.handle);
      this.attachAll(view, patched);
    }
    view.mounted.set(next.id, { system: mounted.system, handle: patched, doc: next });
    return true;
  }

  private mount(
    view: EntityView,
    entityId: EntityId,
    system: AnySystem,
    component: ComponentDoc,
    ctx: SystemContext,
  ): void {
    const handle = system.mount(entityId, component, ctx);
    view.mounted.set(component.id, { system, handle, doc: component });
    this.attachAll(view, handle);
  }

  /** Drops everything one entity has, and forgets it. */
  remove(entityId: EntityId, ctx: SystemContext): EntityView | undefined {
    const view = this.views.get(entityId);
    if (!view) return undefined;

    for (const id of [...view.mounted.keys()]) this.drop(view, id, ctx);
    this.views.delete(entityId);
    return view;
  }

  /** Drops every entity. Used by `dispose`. */
  clear(ctx: SystemContext): void {
    for (const entityId of [...this.views.keys()]) this.remove(entityId, ctx);
  }

  /**
   * Takes an object that finished loading after the mount that asked for it.
   *
   * The identity check is on the **handle**, not on the entity: a delete
   * followed by a rebuild under the same id produces a new one, and the old
   * handle's model would otherwise be attached to a container nothing draws.
   */
  attachLate(entityId: EntityId, handle: SystemHandle, object: Object3D): boolean {
    const view = this.views.get(entityId);
    if (!view) return false;
    for (const mounted of view.mounted.values()) {
      if (mounted.handle !== handle) continue;
      view.container.add(object);
      return true;
    }
    return false;
  }

  /** Every live build that can be drawn in a batch, which is what the batcher groups. */
  *batchableHandles(): Generator<BatchableHandle> {
    for (const view of this.views.values()) {
      for (const mounted of view.mounted.values()) {
        const batchable = mounted.system.batchable?.(mounted.handle);
        if (batchable) yield batchable;
      }
    }
  }

  /**
   * Resolves once everything in flight has landed or failed.
   *
   * Every system that loads, not the one that happens to today: a second
   * asynchronous type is waited for by declaring `whenLoaded`, and this line
   * does not change.
   */
  whenLoaded(): Promise<void> {
    const settled = [...this.systems.values()].map((system) => system.whenLoaded?.());
    return Promise.all(settled).then(() => undefined);
  }

  /** Each system's lines about the scene it drew, in the order the types were registered. */
  diagnose(): readonly string[] {
    return [...this.systems.values()].flatMap((system) => system.diagnose?.() ?? []);
  }

  /**
   * Invalidates every build whose material comes from an asset, so each
   * re-reads what the pool now holds.
   *
   * @returns The entity ids this touched, so the caller can sync exactly those.
   */
  entitiesUsingMaterialAssets(): Set<EntityId> {
    const found = new Set<EntityId>();
    for (const [entityId, view] of this.views) {
      for (const mounted of view.mounted.values()) {
        const asset = mounted.system.materialAsset?.(mounted.handle) ?? null;
        if (asset !== null) found.add(entityId);
      }
    }
    return found;
  }


  private drop(view: EntityView, componentId: ComponentId, ctx: SystemContext): void {
    const mounted = view.mounted.get(componentId);
    if (!mounted) return;
    this.detach(view, mounted.handle);
    mounted.system.unmount(mounted.handle, ctx);
    view.mounted.delete(componentId);
  }

  private attachAll(view: EntityView, handle: SystemHandle): void {
    for (const object of handle.objects) view.container.add(object);
  }

  private detach(view: EntityView, handle: SystemHandle): void {
    for (const object of handle.objects) {
      if (object.parent === view.container) object.removeFromParent();
    }
  }
}
