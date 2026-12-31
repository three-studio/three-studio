import type { AssetId, EntityId } from '@three-studio/core';
import type { ModelComponent } from '@three-studio/render3d/core';
import {
  ComponentSystem,
  ENTITY_ID_KEY,
  defineSystem,
  type SystemContext,
  type SystemHandle,
} from '@three-studio/runtime';
import { Line, Mesh, Points, type Material, type Object3D } from 'three/webgpu';
import { materialsOf, type MaterialHold } from '../materials';
import { holdModel, type ModelHold } from './hold';
import { MissingModels } from './missing';

export interface ModelHandle extends SystemHandle {
  assetId: AssetId | null;
  /** Which node of the file; `''` is the whole thing. See `ModelComponent`. */
  nodePath: string;
  nodeName: string;
  castShadow: boolean;
  receiveShadow: boolean;
  /** The project's material every mesh below wears, or `null` for the file's own. */
  material: MaterialHold | null;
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
  /** Whether it draws the box of a model the project lacks. */
  missing: boolean;
  /** What the file gave. Empty until it lands, and empty forever if it fails. */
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
 * An imported model, which may not be there yet when it is mounted. One whose
 * file is already loaded is drawn by the mount itself: what a script spawns is
 * whole in its first frame, and an undo does not blink.
 *
 * Else the load is in flight for one or more frames, and everything that can go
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
  private readonly missing = new MissingModels();

  mount(entityId: EntityId, component: ModelComponent, ctx: SystemContext): ModelHandle {
    const handle: ModelHandle = {
      assetId: component.assetId,
      nodePath: component.nodePath,
      nodeName: component.nodeName,
      castShadow: component.castShadow,
      receiveShadow: component.receiveShadow,
      material: null,
      sourceMaterials: new Map(),
      hold: null,
      copies: null,
      missing: false,
      objects: [],
    };
    this.name(handle, component.materialId, ctx);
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
    previous: ModelComponent,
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

    if (next.materialId !== previous.materialId) this.name(handle, next.materialId, ctx);
    this.dress(handle);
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
    if (handle.missing) this.missing.release(ctx.arena);
    handle.missing = false;
    if (handle.copies !== null) this.letGoOfCopies(handle.copies, ctx);
    handle.copies = null;
    handle.hold?.dispose();
    handle.hold = null;
    handle.material?.dispose();
    handle.material = null;
    handle.sourceMaterials.clear();
    handle.objects.length = 0;
  }

  /** Resolves once every model in flight has landed or failed. */
  override async whenLoaded(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  /** Holds the material the component names now, before giving back the one it named. */
  private name(handle: ModelHandle, materialId: AssetId | null, ctx: SystemContext): void {
    const before = handle.material;
    handle.material = materialId === null ? null : materialsOf(ctx).hold(materialId, () => this.dress(handle));
    before?.dispose();
  }

  /**
   * Writes the shadow flags and the material onto whatever has arrived.
   *
   * One walk for both, on the arrival as well as on a patch: a model may land
   * frames after the mount that asked for it, and an edit meanwhile finds
   * nothing to write on.
   */
  private dress(handle: ModelHandle): void {
    const material = handle.material?.material ?? null;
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
    // cannot be clicked. See `missing.ts`.
    if (!ctx.assets.knows(assetId)) {
      handle.missing = true;
      this.draw(entityId, handle, this.missing.draw());
      return;
    }

    // Held before anything is awaited: an unmount during the load gives back
    // what this took, and a remount finds the load already under way.
    handle.copies = this.copiesOf(assetId);
    const hold = holdModel(
      ctx.assets,
      assetId,
      handle.nodePath === '' ? null : { path: handle.nodePath, name: handle.nodeName },
    );
    handle.hold = hold;
    if (hold.landed !== null) {
      this.draw(entityId, handle, hold.landed);
      return;
    }

    const pending = hold.object
      .then((object) => {
        // A file that cannot be read, or a node it does not have: said by who found out.
        // And refused when this handle is no longer the one mounted there.
        if (object === null || !ctx.attach(entityId, handle, object)) return;
        this.draw(entityId, handle, object);
      })
      .finally(() => {
        this.pending.delete(pending);
      });
    this.pending.add(pending);
  }

  /** Has a handle draw an object, in this world's own materials and as its component dresses it. */
  private draw(entityId: EntityId, handle: ModelHandle, object: Object3D): void {
    const { copies } = handle;
    object.traverse((child) => {
      child.userData[ENTITY_ID_KEY] = entityId;
      if (copies !== null) drawOwnCopies(child, copies.copies);
    });
    handle.objects.push(object);
    this.dress(handle);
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

export const modelSystem = defineSystem('model', () => new ModelSystem());
