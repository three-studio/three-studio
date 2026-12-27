import { documentsOf, materialKind, type AssetId, type EntityId, type ModelComponent } from '@three-studio/core';
import { Line, Mesh, Points, type Material, type Object3D } from 'three/webgpu';
import type { ModelHold } from '../../assets/AssetCache';
import { ComponentSystem, type SystemContext, type SystemHandle } from '../../systems/ComponentSystem';
import { ENTITY_ID_KEY } from '../../systems/identity';
import { buildMaterial } from '../../systems/material';
import { SharedMaterial } from '../../systems/ResourceArena';
import { createMissingModel } from './missingModel';

export interface ModelHandle extends SystemHandle {
  assetId: AssetId | null;
  /** Which node of the file; `''` is the whole thing. See `ModelComponent`. */
  nodePath: string;
  nodeName: string;
  castShadow: boolean;
  receiveShadow: boolean;
  /**
   * The material asset every mesh below is drawing, or `null` for the file's own.
   *
   * A key, not the object: it is what `unmount` gives back to the pool, and
   * holding the object instead would leave the count one short for every model
   * that ever named a material.
   */
  materialKey: AssetId | null;
  /**
   * What each mesh drew before an override was written onto it.
   *
   * Filled on the first override and read when one is taken away. Without it,
   * clearing the material field leaves the last one assigned: the file's own
   * belongs to the asset cache and is still perfectly alive, but this clone no
   * longer has a reference to it anywhere.
   *
   * Lazily, so a model nobody re-materialled — which is nearly all of them —
   * carries an empty map and nothing else.
   */
  readonly sourceMaterials: Map<Mesh, Material | Material[]>;
  /**
   * What keeps the file loaded while this handle draws it, taken at the mount
   * and given back at the unmount. `null` with no asset, or one the project
   * lacks.
   */
  hold: ModelHold | null;
  /** This world's copies of the file's materials, which it draws; `null` whenever `hold` is. */
  copies: WorldCopies | null;
  /** Grows when the load lands. Empty until then, and empty forever if it fails. */
  readonly objects: Object3D[];
}

/** One model file's materials as one world draws them, and how many of its placements do. */
interface WorldCopies {
  readonly assetId: AssetId;
  holders: number;
  /** The file's material → this world's copy of it. */
  readonly copies: Map<Material, Material>;
}

/**
 * An imported glTF, which is the only thing here that does not exist yet when
 * it is mounted.
 *
 * The load is in flight for one or more frames, and everything that can go
 * wrong in that window has gone wrong at least once: the entity is deleted, the
 * component is edited, or the entity is rebuilt under the same id. The handle
 * itself is the identity that answers all three — the reconciler drops an
 * arrival whose handle is no longer the mounted one.
 *
 * It draws **one node or the whole file**, which is what an unpacked model is
 * made of: `unpackModel` turns an import into one entity per node, each naming
 * its own `nodePath`, and each of them then transformable, selectable and given
 * a material of its own. That is the arrangement Unity's imported prefab has —
 * a leaf pointing at a sub-asset of the model file — and the reason it is here
 * rather than on `mesh` is that `GeometryDef` is thirteen primitives with no way
 * to name a file, while this system already loads asynchronously, and owns
 * nothing of a file but its world's copies of the materials.
 */
export class ModelSystem extends ComponentSystem<ModelComponent, ModelHandle> {
  /** In-flight loads, so `whenLoaded()` can wait for a settled scene. */
  private readonly pending = new Set<Promise<void>>();
  /**
   * This world's own copies of each model's materials, by asset.
   *
   * The geometry and the images of a model are the project's, shared by every
   * world that draws it — the edit view and Play hold one model, not two. Its
   * materials are not: a script reaches them through its entity's object, and a
   * tint, a fade or an emissive pulse is the common case. Shared, that write
   * would land in the edit view's materials too, unseen during Play — only the
   * game is drawn then — and still there after Stop. So each world draws copies
   * of its own, made once per world and per asset, the first time an arrival
   * meets each material: a material is a few uniforms, cloned in microseconds,
   * and its copy compiles as it does.
   *
   * One system per reconciler, and so per world: two placements in one world
   * share these, as two clones of one file always shared their materials.
   */
  private readonly own = new Map<AssetId, WorldCopies>();

  override materialAsset(handle: ModelHandle): AssetId | null {
    return handle.materialKey;
  }

  mount(entityId: EntityId, component: ModelComponent, ctx: SystemContext): ModelHandle {
    const handle: ModelHandle = {
      assetId: component.assetId,
      nodePath: component.nodePath,
      nodeName: component.nodeName,
      castShadow: component.castShadow,
      receiveShadow: component.receiveShadow,
      materialKey: null,
      sourceMaterials: new Map(),
      hold: null,
      copies: null,
      objects: [],
    };
    // Before the load, so the material is in hand when the object arrives: the
    // arrival is a callback, and reaching for the pool from there would take a
    // reference the reconciler may already have dropped the handle for.
    this.claimMaterial(handle, component, ctx);
    this.load(entityId, handle, ctx);
    return handle;
  }

  /**
   * Shadow flags and the material are written onto what has already arrived; a
   * different asset or a different node is a different object.
   *
   * Remounting for a shadow flag — or for a material — would restart a glTF
   * load, a network fetch and a parse, because a checkbox moved. The material is
   * the stronger case of the two: it is the field an author drags a swatch onto,
   * and a reload per drop is the difference between choosing a material and
   * waiting for one.
   */
  patch(
    handle: ModelHandle,
    _previous: ModelComponent,
    next: ModelComponent,
    ctx: SystemContext,
  ): ModelHandle | 'remount' {
    if (handle.assetId !== next.assetId) return 'remount';
    if (handle.nodePath !== next.nodePath) return 'remount';

    handle.castShadow = next.castShadow;
    handle.receiveShadow = next.receiveShadow;
    // The name is only a fallback for a path that has stopped resolving, so a
    // change to it alone is not worth a reload of the file.
    handle.nodeName = next.nodeName;

    if (handle.materialKey !== next.materialId) {
      if (handle.materialKey !== null) ctx.arena.releaseMaterial(handle.materialKey);
      this.claimMaterial(handle, next, ctx);
    }

    this.dress(handle, ctx);
    return handle;
  }

  /**
   * Gives back what it took, and frees nothing of the file.
   *
   * A loaded file's geometries, materials and images belong to the asset cache,
   * which hands out clones sharing them: disposing them here would free buffers
   * every other placement of the same model is still drawing. The hold says
   * this one is done; the cache frees once no hold is left. The world's copies
   * of the materials are this system's, and the last placement retires them.
   */
  unmount(handle: ModelHandle, ctx: SystemContext): void {
    if (handle.copies !== null) this.letGoOfCopies(handle.copies, ctx);
    handle.copies = null;
    handle.hold?.dispose();
    handle.hold = null;
    if (handle.materialKey !== null) ctx.arena.releaseMaterial(handle.materialKey);
    handle.materialKey = null;
    handle.sourceMaterials.clear();
    handle.objects.length = 0;
  }

  /** Resolves once every model in flight has landed or failed. */
  override async whenLoaded(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  /**
   * Takes a reference on the shared material this model draws with, if any.
   *
   * Read-only against the pool once it is there, exactly as `MeshSystem` is on
   * the same path: whether the asset's definition changed, and what to do about
   * it, is decided once by the library pass in `SceneBinder.setLibraries`.
   * Deciding it again per model, against a stale copy, is the defect.
   */
  private claimMaterial(
    handle: ModelHandle,
    component: ModelComponent,
    ctx: SystemContext,
  ): void {
    handle.materialKey = component.materialId;
    if (component.materialId === null) return;

    const definition = documentsOf(ctx.libraries, materialKind).get(component.materialId);
    if (definition === undefined) {
      // An id naming a material the project no longer holds. Left on the file's
      // own material rather than blanked, and the key given back so the count
      // stays balanced.
      handle.materialKey = null;
      return;
    }
    ctx.arena.material(
      component.materialId,
      () => new SharedMaterial(buildMaterial(definition, ctx.assets)),
    );
  }

  /** The material a handle should be drawing, or `null` for the file's own. */
  private materialFor(handle: ModelHandle, ctx: SystemContext): Material | null {
    if (handle.materialKey === null) return null;
    return ctx.arena.peekMaterial(handle.materialKey)?.material ?? null;
  }

  /**
   * Writes the shadow flags and the material onto whatever has arrived.
   *
   * One walk for both, and it runs on the arrival as well as on a patch: a model
   * lands one or more frames after the mount that asked for it, so the settings
   * it was mounted with have to be applied twice or not at all.
   */
  private dress(handle: ModelHandle, ctx: SystemContext): void {
    const material = this.materialFor(handle, ctx);
    for (const object of handle.objects) {
      object.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        child.castShadow = handle.castShadow;
        child.receiveShadow = handle.receiveShadow;

        if (material !== null) {
          // Remembered before it is overwritten, and only the first time: a
          // second override must not record the first one as the original.
          if (!handle.sourceMaterials.has(child)) {
            handle.sourceMaterials.set(child, child.material);
          }
          // Assigned, never disposed. The mesh's own material belongs to the
          // asset cache, and every other clone of this file is still drawing
          // it.
          child.material = material;
          return;
        }

        const source = handle.sourceMaterials.get(child);
        if (source !== undefined) {
          child.material = source;
          handle.sourceMaterials.delete(child);
        }
      });
    }
  }

  private load(entityId: EntityId, handle: ModelHandle, ctx: SystemContext): void {
    const { assetId } = handle;
    if (assetId === null) return;

    // Asked before loading, because it is not a failure. A scene that names a
    // deleted asset is ordinary — the delete dialog says the reference will be
    // kept — and it used to reach here, throw `Unknown model asset`, and be
    // reported as a stack trace against an entity that then drew nothing.
    // Nothing is the one thing that cannot be fixed: it is invisible and it
    // cannot be clicked. See `missingModel.ts`.
    if (!ctx.assets.knows(assetId)) {
      const placeholder = createMissingModel();
      // Deferred, and that is not a stylistic choice. `mount` has not returned
      // this handle yet, so the reconciler does not know it is the one mounted
      // on this entity — and `attach` refuses a handle it does not recognise,
      // which is the guard that stops a late arrival from being drawn under an
      // entity that has since been rebuilt. Placing synchronously walked
      // straight into it: the box was built, refused, and never appeared.
      //
      // In `pending` like a real load, so `whenLoaded()` still describes a
      // settled scene — which is what the export and the headless harness wait
      // on before they believe what they see.
      const pending = Promise.resolve()
        .then(() => {
          this.place(entityId, handle, ctx, placeholder);
        })
        .finally(() => {
          this.pending.delete(pending);
        });
      this.pending.add(pending);
      return;
    }

    // Held before anything is awaited: an unmount during the load gives back
    // what this took, and a remount finds the load already under way.
    handle.copies = this.copiesOf(assetId);
    handle.hold = ctx.assets.holdModel(
      assetId,
      handle.nodePath === '' ? null : { path: handle.nodePath, name: handle.nodeName },
    );
    const pending = handle.hold.object
      .then((object) => {
        if (object === null) {
          console.warn(
            `[scene] ${assetId} has no node "${handle.nodePath}"${
              handle.nodeName === '' ? '' : ` (${handle.nodeName})`
            }; nothing drawn.`,
          );
          return;
        }

        this.place(entityId, handle, ctx, object);
      })
      .catch((error: unknown) => {
        console.error(`[scene] failed to load model ${assetId}:`, error);
      })
      .finally(() => {
        this.pending.delete(pending);
      });

    this.pending.add(pending);
  }

  /**
   * Hands an arrival to the reconciler and dresses it.
   *
   * Refused when this handle is no longer the one mounted there, and kept only
   * once it is accepted — otherwise the handle would hold an object nothing ever
   * drew, and `unmount` would have to know about it.
   */
  private place(
    entityId: EntityId,
    handle: ModelHandle,
    ctx: SystemContext,
    object: Object3D,
  ): void {
    const { copies } = handle;
    object.userData[ENTITY_ID_KEY] = entityId;
    object.traverse((child) => {
      child.userData[ENTITY_ID_KEY] = entityId;
      if (copies !== null) drawOwnCopies(child, copies.copies);
    });

    if (!ctx.attach(entityId, handle, object)) return;
    handle.objects.push(object);
    this.dress(handle, ctx);
  }

  /** This world's copies of a model's materials, counting one more placement that draws them. */
  private copiesOf(assetId: AssetId): WorldCopies {
    const found = this.own.get(assetId);
    if (found !== undefined) {
      found.holders += 1;
      return found;
    }
    const made: WorldCopies = { assetId, holders: 1, copies: new Map() };
    this.own.set(assetId, made);
    return made;
  }

  /**
   * One placement fewer. The last one in this world retires the copies — the
   * frame in flight may still be drawing with them — before its hold goes
   * back to the cache.
   */
  private letGoOfCopies(world: WorldCopies, ctx: SystemContext): void {
    world.holders -= 1;
    if (world.holders > 0) return;
    for (const copy of world.copies.values()) ctx.arena.retire(copy);
    this.own.delete(world.assetId);
  }
}

/**
 * Has a drawable draw this world's copies of its materials, each made the
 * first time the world meets it.
 *
 * A copy shares the file's textures, which the cache owns: `clone` copies a
 * material's fields, its maps by reference, and retiring the copy frees the
 * copy alone.
 */
function drawOwnCopies(child: Object3D, copies: Map<Material, Material>): void {
  if (!(child instanceof Mesh || child instanceof Line || child instanceof Points)) return;
  const own = (material: Material): Material => {
    const found = copies.get(material);
    if (found !== undefined) return found;
    const copy = material.clone();
    copies.set(material, copy);
    return copy;
  };
  child.material = Array.isArray(child.material) ? child.material.map(own) : own(child.material);
}
