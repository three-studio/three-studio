import type { AssetId, EntityId } from '@three-studio/core';
import type { MaterialDef, MeshComponent } from '@three-studio/render3d/core';
import {
  ComponentSystem,
  ENTITY_ID_KEY,
  defineSystem,
  type SystemContext,
  type SystemHandle,
} from '@three-studio/runtime';
import { Mesh } from 'three/webgpu';
import { batchesOf } from '../batches';
import { buildGeometry, geometryKeyOf, stableKey } from '../geometry';
import { buildMaterial, patchMaterial, sameTextureSlots, type BuiltMaterial } from '../material';
import { materialsOf, type MaterialHold } from '../materials';

/** What a mesh component built, brought up to date by each patch and by the shared material it wears. */
export interface MeshHandle extends SystemHandle {
  readonly mesh: Mesh;
  readonly objects: readonly Mesh[];
  /** Identifies the pooled geometry this handle holds a reference to. */
  geometryKey: string;
  /**
   * The component's own material, worn where it names none of the project's, or
   * one the project lacks. Kept by reference: immer preserves the identity of
   * what an edit did not touch, so the same object is the same values.
   */
  values: MaterialDef;
  /** Built from `values`, for this mesh alone; `null` while it wears the project's. */
  own: BuiltMaterial | null;
  /** The project's material it names. */
  shared: { readonly assetId: AssetId; readonly hold: MaterialHold } | null;
}

/**
 * The mesh: geometry from the pool, material shared or its own, and the one
 * `Mesh` object that outlives every edit of either, which keeps whatever points
 * at it — the outline, the gizmo, a batch slot — pointing at the same thing.
 *
 * Each part is replaced alone, and only by an edit that touches it. That is
 * worth 240ms per inspector drag on a subdivided ground: dragging the tiling pad
 * used to throw away and rebuild a 550k-triangle geometry, a node material and
 * its textures, sixty times a second.
 */
export class MeshSystem extends ComponentSystem<MeshComponent, MeshHandle> {
  mount(entityId: EntityId, component: MeshComponent, ctx: SystemContext): MeshHandle {
    const geometryKey = geometryKeyOf(component.geometry);
    const mesh = new Mesh(ctx.arena.geometry(geometryKey, () => buildGeometry(component.geometry)));
    mesh.userData[ENTITY_ID_KEY] = entityId;
    const handle: MeshHandle = { mesh, objects: [mesh], geometryKey, values: component.material, own: null, shared: null };
    if (component.materialId !== null) this.name(handle, component.materialId, ctx);
    this.dress(handle, component, ctx);
    return handle;
  }

  /** Never `'remount'`: whatever changed, the rest of the mesh stands. */
  patch(handle: MeshHandle, previous: MeshComponent, next: MeshComponent, ctx: SystemContext): MeshHandle {
    const geometryKey = geometryKeyOf(next.geometry);
    if (geometryKey !== handle.geometryKey) {
      handle.mesh.geometry = ctx.arena.geometry(geometryKey, () => buildGeometry(next.geometry));
      ctx.arena.releaseGeometry(handle.geometryKey);
      handle.geometryKey = geometryKey;
    }

    const { own, values } = handle;
    handle.values = next.material;
    if (own !== null && values !== next.material) {
      if (sameTextureSlots(values, next.material)) patchMaterial(own, next.material);
      else {
        // A slot changed, so the shader changes: another material.
        ctx.arena.retire(own);
        handle.own = null;
      }
    }

    if (next.materialId !== previous.materialId) this.name(handle, next.materialId, ctx);
    this.dress(handle, next, ctx);
    return handle;
  }

  unmount(handle: MeshHandle, ctx: SystemContext): void {
    batchesOf(ctx).drop(handle.mesh);
    ctx.arena.releaseGeometry(handle.geometryKey);
    handle.shared?.hold.dispose();
    if (handle.own !== null) ctx.arena.retire(handle.own);
  }

  /** Holds the material the component names now, before giving back the one it named. */
  private name(handle: MeshHandle, materialId: AssetId | null, ctx: SystemContext): void {
    const before = handle.shared;
    handle.shared =
      materialId === null
        ? null
        : { assetId: materialId, hold: materialsOf(ctx).hold(materialId, () => this.wear(handle, ctx)) };
    before?.hold.dispose();
  }

  private dress(handle: MeshHandle, component: MeshComponent, ctx: SystemContext): void {
    handle.mesh.castShadow = component.castShadow;
    handle.mesh.receiveShadow = component.receiveShadow;
    this.wear(handle, ctx);
  }

  /**
   * Puts on the project's material the mesh names, or its own values where
   * there is none, and says what it can be drawn alongside.
   *
   * Its own is built for it alone, which is what lets a slider's drag write its
   * uniforms in place: one shared by every mesh of the same values would have to
   * be built again for the one edited, and a node material is a shader pipeline.
   * And it is let go of while the project's is worn, or it would leak each time
   * a mesh is linked.
   */
  private wear(handle: MeshHandle, ctx: SystemContext): void {
    const { mesh, shared, values } = handle;
    let material = shared?.hold.material ?? null;
    let key = shared?.assetId ?? '';
    if (material === null) {
      handle.own ??= buildMaterial(values, ctx.assets);
      material = handle.own.material;
      // Written out here rather than at each regroup: serialising a material
      // for three thousand meshes on every keystroke costs more than the batch saves.
      key = stableKey(values);
    } else if (handle.own !== null) {
      ctx.arena.retire(handle.own);
      handle.own = null;
    }
    mesh.material = material;
    batchesOf(ctx).put({
      mesh,
      geometry: mesh.geometry,
      material,
      batchKey: `${handle.geometryKey}|${key}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`,
    });
  }
}

export const meshSystem = defineSystem('mesh', () => new MeshSystem());
