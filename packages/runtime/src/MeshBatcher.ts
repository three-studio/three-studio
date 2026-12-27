import { assertDefined, fixedId, renderingBatching } from '@three-studio/core';
import {
  BatchedMesh,
  type BufferGeometry,
  type Intersection,
  type Material,
  type Mesh,
  type Object3D,
} from 'three/webgpu';
import { defineDrawing, type Drawing } from './drawings';
import { EntityObject } from './EntityObject';
import type { SystemContext } from './systems/ComponentSystem';

/**
 * Fewer than this and the bookkeeping costs more than the draw calls it saves.
 * A batch of one is strictly worse than the mesh it replaces.
 *
 * A threshold for *creating* a batch, and only that. A group that falls under it
 * later keeps the object it has: destroying it means re-uploading the geometry
 * and re-registering every instance, and the next edit that brings the member
 * back would pay the same again. Hiding one of four cubes used to do exactly
 * that, twice.
 */
const MIN_BATCH_SIZE = 4;

/**
 * Spare instance slots to open a batch with, so the next object placed in a
 * field of three thousand does not rebuild all three thousand.
 *
 * `maxInstanceCount` is fixed at construction — it sizes the matrix texture and
 * the multi-draw arrays — so growth has to be paid for up front or not at all.
 * A quarter over, plus a floor for small groups: 64 bytes of matrix texture per
 * spare slot, against a full geometry upload per placement.
 */
const headroomFor = (members: number): number => Math.ceil(members * 1.25) + 8;

/**
 * The layer everything in this project lives on — three's default, and the only
 * one `Raycaster` is ever pointed at. Nothing else in the repo touches layers,
 * so a member can be taken out of it and put back without asking anyone.
 */
const RAYCAST_LAYER = 0;

/**
 * A build that can be drawn in one call alongside others like it: what the
 * batches read of it, and nothing else of the component it came from.
 */
export interface BatchableHandle {
  readonly mesh: Mesh;
  readonly geometry: BufferGeometry;
  readonly material: Material;
  /**
   * What this build can be drawn alongside. Two builds share a batch when they
   * share this string; the system that made them decides what goes into it.
   */
  readonly batchKey: string;
}

interface BatchGroup {
  readonly mesh: BatchedMesh;
  /** What every instance draws; kept so a new member can be added in place. */
  readonly geometryId: number;
  /** The hidden meshes whose world matrices feed it. */
  members: Member[];
  /** The same, keyed for the one lookup that has to be fast: a click. */
  readonly bySlot: Map<number, Mesh>;
}

/** One hidden mesh, and the slot its batch draws it from. */
interface Member {
  readonly mesh: Mesh;
  readonly slot: number;
  /** What the mesh hangs from, which says when it is placed again; `null`, and it is written at every draw. */
  readonly entity: EntityObject | null;
  /** Its entity's `placed` when its matrix was last written: the slot holds that one. */
  written: number;
}

/** What no `placed` is: a slot just handed out holds the identity until the next draw writes it. */
const UNWRITTEN = -1;

/**
 * Whether the author wants this mesh drawn — which is a different question from
 * whether its own `visible` flag is set.
 *
 * The mesh's own flag is ours: joining a batch hides it, because the batch
 * draws it instead. Asking about it here is a loop — the batch hides its
 * members, the next regroup sees them hidden and drops the group, disposing the
 * batch, which unhides them, and the one after that builds it again. That ran
 * twice a frame while a slider was dragged, and freeing GPU buffers under a
 * frame still being encoded is what surfaced as `setIndexBuffer: parameter 1 is
 * not of type GPUBuffer`.
 *
 * The entity's own visibility lives on the container above it, so the walk
 * starts there. Three does not inherit `visible` into `matrixWorld`, so a mesh
 * under a hidden parent still reports one — the question has to be asked all
 * the way up rather than one level.
 */
export function isVisibleInHierarchy(mesh: Object3D): boolean {
  let current: Object3D | null = mesh.parent;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

/**
 * Draws meshes that share a geometry and a material in one call.
 *
 * On or off by the project's settings, the same answer in the editor as in the
 * game: a click on a batch resolves through `objectAt` to the instance it landed
 * on, and the outline and the gizmo work off the entity's container, which a
 * batched mesh still hangs from.
 *
 * Measured at 2000–3000 instances: a frame goes from 11.5ms to 8.4ms in play,
 * and from 8.9ms to 8.4ms in the viewport. The saving is CPU-side per-object
 * work, not fewer submissions — three's WebGPU backend still reports one draw
 * call per instance, so the usual "N calls become one" does not hold here yet.
 *
 * A drawing rather than a component's system because it reads every mesh of the
 * scene at once: the meshes come to it as their system builds them (`put`,
 * `drop`), whatever a script or an edit does with them after.
 */
export class MeshBatcher implements Drawing {
  /**
   * Read once: a world's settings are those it was built with, so the edit
   * view, Play and a build of one project answer alike for as long as they live.
   */
  private readonly enabled: boolean;
  /** What can be drawn in a batch, by its mesh, which outlives every edit of its component: the oldest first. */
  private readonly handles = new Map<Mesh, BatchableHandle>();
  /** The lights that cast a shadow. None means per-instance culling is safe; see `createBatch`. */
  private readonly casters = new Set<Object3D>();
  private readonly batches = new Map<string, BatchGroup>();
  /** Which batch draws each batched mesh. */
  private readonly drawnBy = new Map<Mesh, BatchGroup>();
  /**
   * True when a batch's *membership* may have changed — a mesh built, patched
   * or gone, a visibility flipped.
   *
   * A move changes none of those, which is why the groups are not simply read
   * again at each draw: that walked all 2000 meshes of a scene, once per frame
   * of a drag, to arrive at the same answer.
   */
  private dirty = false;

  constructor(private readonly ctx: SystemContext) {
    this.enabled = ctx.settings.get(renderingBatching);
  }

  /** Has `handle` drawn in a batch where others are like it, in place of what its mesh was built as before. */
  put(handle: BatchableHandle): void {
    this.handles.set(handle.mesh, handle);
    this.dirty = true;
  }

  /** The mesh is no more. */
  drop(mesh: Mesh): void {
    this.handles.delete(mesh);
    this.dirty = true;
  }

  visibilityChanged(): void {
    this.dirty = true;
  }

  /**
   * Whether a light casts a shadow: one that does takes the per-instance
   * culling of every batch away, and the last to stop gives it back. Neither
   * changes what any of them holds.
   */
  castShadow(light: Object3D, casts: boolean): void {
    if (casts) this.casters.add(light);
    else this.casters.delete(light);

    const cull = this.casters.size === 0;
    for (const group of this.batches.values()) {
      if (group.mesh.perObjectFrustumCulled === cull) continue;
      group.mesh.perObjectFrustumCulled = cull;
      // Giving culling up is not enough to get the culled instances back: with
      // sorting off too, `onBeforeRender` skips its work entirely, and changing
      // the flag is not a change it watches for. Whatever the last culled pass
      // decided would stand — the instances off screen at that moment never
      // coming back.
      if (!cull) this.refreshDrawList(group);
    }
  }

  /**
   * Groups again what changed, once however many meshes a frame placed, then
   * has each batch draw its members where the world's walk has just put them.
   *
   * Through `forEach` and a function made once: a `Map`'s iterator would be made
   * for it each frame.
   */
  renderPrep(): void {
    if (!this.enabled) return;
    if (this.dirty) this.regroup();
    this.batches.forEach(writeMembers);
  }

  /**
   * Regroups only what changed.
   *
   * Building a `BatchedMesh` uploads a geometry and registers every instance,
   * and doing that for three thousand objects because one of them was renamed
   * would cost far more than the batch ever saves. A group that can absorb its
   * difference keeps the object it already has.
   */
  private regroup(): void {
    this.dirty = false;

    const groups = new Map<string, BatchableHandle[]>();
    for (const handle of this.handles.values()) {
      // Anything hidden is left out rather than given a zero matrix: three's
      // per-instance visibility would need its own bookkeeping, and a batch
      // is regrouped whenever the document changes anyway.
      if (!isVisibleInHierarchy(handle.mesh)) continue;

      const members = groups.get(handle.batchKey);
      if (members) members.push(handle);
      else groups.set(handle.batchKey, [handle]);
    }

    for (const [key, group] of [...this.batches]) {
      const members = groups.get(key);
      if (members && this.refit(group, members)) continue;
      this.disposeBatch(key);
    }

    for (const [key, members] of groups) {
      if (this.batches.has(key)) continue;
      // Below the threshold the bookkeeping costs more than the draw calls it
      // saves, and a batch of one is strictly worse than the mesh it replaces.
      if (members.length < MIN_BATCH_SIZE) continue;
      this.createBatch(key, members);
    }
  }

  /**
   * Gives a mesh back to itself, if it is still ours to give.
   *
   * A regroup visits the batches in creation order, and a mesh can move from
   * one that already exists to another that already exists — flipping
   * `castShadow` is enough, it is in the key. When the batch that *gains* it is
   * visited first, the batch that loses it comes to this point with the mesh
   * already re-homed, and handing it back unconditionally would undo that: the
   * mesh would be drawn by itself *and* as an instance.
   *
   * The old code could not reach this. Any membership change disposed both
   * batches and rebuilt them, which made the collision impossible by brute
   * force; making membership incremental took that away without replacing it.
   */
  private handBack(group: BatchGroup, mesh: Mesh): void {
    if (this.drawnBy.get(mesh) !== group) return;
    this.drawnBy.delete(mesh);
    mesh.visible = true;
    // Back in the raycast too — see `hide`.
    mesh.layers.enable(RAYCAST_LAYER);
  }

  /**
   * Takes a mesh out of the picture its own object used to draw.
   *
   * Hidden rather than removed: it still carries the transform physics and
   * scripts move, and its world matrix is the one the batch draws it with.
   *
   * Out of the raycast layers as well, which `visible` alone does not do —
   * three's raycaster tests `layers` and nothing else, so a field of three
   * thousand batched crates was answering six thousand hit tests per click:
   * three thousand hidden meshes whose intersections `Picker` sorts by distance
   * and then throws away, and three thousand instances of the batch that
   * actually answers.
   */
  private hide(mesh: Mesh): void {
    mesh.visible = false;
    mesh.layers.disable(RAYCAST_LAYER);
  }

  /** Has a batch draw `mesh` from now on, in a slot of its own. */
  private join(group: BatchGroup, mesh: Mesh): void {
    const slot = group.mesh.addInstance(group.geometryId);
    const entity = mesh.parent instanceof EntityObject ? mesh.parent : null;
    group.members.push({ mesh, slot, entity, written: UNWRITTEN });
    group.bySlot.set(slot, mesh);
    this.drawnBy.set(mesh, group);
    this.hide(mesh);
  }

  /**
   * Makes a batch write its multi-draw list one more time.
   *
   * There is no public flag for it: the one `onBeforeRender` reads is raised
   * only by a change to an instance. Turning one instance invisible and
   * straight back leaves the batch exactly as it was — nothing renders in
   * between — and raises it.
   */
  private refreshDrawList(group: BatchGroup): void {
    const slot = group.bySlot.keys().next().value;
    if (slot === undefined) return;
    group.mesh.setVisibleAt(slot, false);
    group.mesh.setVisibleAt(slot, true);
  }

  /**
   * Brings an existing batch in line with what its key now holds, or says it
   * cannot.
   *
   * `deleteInstance` frees a slot id without moving any other, and `addInstance`
   * reuses freed ids first, so the members that stayed keep their slots, their
   * matrices and the answer `objectAt` gives for them.
   *
   * @returns Whether the group survives. `false` means the caller must dispose
   *   it and let the create pass build a new one.
   */
  private refit(group: BatchGroup, members: BatchableHandle[]): boolean {
    /*
     * The batch draws **one** material object, chosen when it was built, and
     * nothing about the group's key can see that object move.
     *
     * `batchKey` names a material *asset* (or serialises an embedded
     * definition), so replacing what an asset id resolves to — a texture slot
     * changed, which is a different shader pipeline — leaves the key identical
     * while every member switches to a new object and the old one goes into the
     * retire queue. The next `beginFrame` frees it and the batch draws with a
     * destroyed pipeline. And an embedded material belongs to the member the
     * batch took it from, and leaves the scene with it.
     *
     * Either way the batch takes one a member holds now: every member draws the
     * same definition, which is what the key says, so the material object is
     * all that changed. Rebuilding instead uploaded the geometry and every
     * matrix again, and a game that spawns and destroys did it every frame —
     * the member a batch takes its material from is its oldest, the first a
     * churn destroys. The newest's, then, which a churn keeps longest.
     */
    const drawn = group.mesh.material;
    if (!members.some((member) => member.material === drawn)) {
      const newest = members[members.length - 1];
      if (newest === undefined) return false;
      group.mesh.material = newest.material;
    }

    /*
     * Nothing moved, which is the answer almost every time.
     *
     * A regroup runs on every frame of an inspector drag — each patch puts its
     * mesh again, and editing an embedded material changes its serialised key —
     * so this path is walked for three thousand meshes sixty times a second to
     * conclude that the group is what it was. It has to cost nothing: the
     * difference below allocates a `Set` and an array of N, where this allocates
     * neither. A mesh put again keeps its place among them, so an untouched
     * group always presents itself the same way round.
     */
    if (
      group.members.length === members.length &&
      group.members.every((member, index) => member.mesh === members[index]?.mesh)
    ) {
      return true;
    }

    const wanted = new Set(members.map((member) => member.mesh));
    const kept: Member[] = [];
    for (const member of group.members) {
      if (wanted.has(member.mesh)) {
        kept.push(member);
        wanted.delete(member.mesh);
        continue;
      }
      group.mesh.deleteInstance(member.slot);
      group.bySlot.delete(member.slot);
      this.handBack(group, member.mesh);
    }

    // `maxInstanceCount` is fixed at construction, and `addInstance` throws
    // rather than growing. Over it, a rebuild is the only way to make room.
    if (kept.length + wanted.size > group.mesh.maxInstanceCount) return false;

    group.members = kept;
    for (const mesh of wanted) this.join(group, mesh);
    group.mesh.name = `Batch(${kept.length})`;
    return kept.length > 0;
  }

  private createBatch(key: string, members: BatchableHandle[]): void {
    const [first] = members;
    if (first === undefined) return;
    const position = first.geometry.getAttribute('position');
    const index = first.geometry.getIndex();

    /*
     * `BatchedMesh` rather than `InstancedMesh`, and the difference decided the
     * feature: an `InstancedMesh` is culled as one object, so a field of three
     * thousand rocks drew all of them whenever any was on screen — 4.8M
     * triangles against 51K for the same view unbatched, and slower for the
     * trouble. This culls per instance.
     *
     * **But only when nothing casts a shadow**, and the reason is a collision
     * inside three rather than anything here.
     *
     * A `BatchedMesh` holds **one** multi-draw list and rebuilds it in
     * `onBeforeRender`, for whichever camera is passed. Under the WebGPU
     * renderer a shadow map is not a pass of its own that runs before the
     * frame: `ShadowNode.updateBefore` calls `renderer.render(scene,
     * shadow.camera)` (`ShadowNode.js:710`) from inside the node update of a
     * lit material — which happens inside `Renderer.renderObject`, *after* that
     * object's `onBeforeRender` (`Renderer.js:3558`) and *before* its draw is
     * encoded. So the batch builds its list for the view camera, the nested
     * shadow render immediately overwrites it with the light's frustum, and the
     * colour pass draws that. `BatchedMesh.onBeforeShadow` exists for exactly
     * this and is called only by `WebGLShadowMap`; the WebGPU path never calls
     * it. (three 0.185.1.)
     *
     * **Measured, because reading it twice was not enough.** 3600 spheres in
     * one batch, 11M source triangles, one shadow-casting sun, the editor
     * camera on the whole field:
     *
     * | | drawn | median | p95 |
     * |---|---|---|---|
     * | as shipped | 3600 / 3600 | 11.7 ms | 12.7 ms |
     * | culling forced on | **30** / 3600 | 8.2 ms | 10.0 ms |
     *
     * Thirty. The frame is faster because the scene is gone: thirty is what the
     * sun's 5-unit ortho box holds. That is the open defect exactly — a shadow frustum
     * narrower than the field left 178 of 2000 crates on screen — and it is not
     * a bug that has since been fixed.
     *
     * There is no seam to fix it behind: nothing runs between the nested shadow
     * render and the colour draw. Making the shadow pass reuse the view's list
     * would cull shadows by the view frustum, so an instance just off screen
     * would stop casting onto what is on screen. Giving the shadow pass a mesh
     * of its own doubles the geometry and the walk. Both are worse than the
     * thing they buy, which brings us to what that is:
     *
     * **it buys nothing measurable here.** With shadows switched off — where
     * the culling *is* correct, 3120 of 3600 drawn — the frame sits at 8.4 ms
     * either way, which is the 120 Hz vsync. The saving is real and smaller
     * than the budget. Worth reopening on a field that misses vsync with the
     * culling off, and not before.
     *
     * So the culling is given up in exactly the scenes that cannot have it. A
     * large static field with no shadow-casting light — the case it was built
     * for — keeps it.
     */
    const batched = new BatchedMesh(
      headroomFor(members.length),
      position?.count ?? 0,
      index?.count ?? 0,
      first.material,
    );
    batched.castShadow = first.mesh.castShadow;
    batched.receiveShadow = first.mesh.receiveShadow;
    batched.perObjectFrustumCulled = this.casters.size === 0;

    /*
     * Sorting off, and it is what closes the waste rather than working around it.
     *
     * `onBeforeRender` returns early only when visibility, per-instance culling
     * and sorting are *all* off. Sorting is on by default, so the list was
     * rebuilt for every camera even in the scenes that had already surrendered
     * per-instance culling — the six shadow faces included, each one walking
     * every instance and sorting the result. With both off the list is written
     * once and no camera can overwrite it again.
     *
     * Front-to-back order buys overdraw only for transparent geometry, and
     * `batchKey` does not separate transparent from opaque — batching
     * transparency is a different question, not answered here.
     */
    batched.sortObjects = false;

    /*
     * And no whole-object culling, because three cannot be told when it went
     * stale. `setMatrixAt` writes the matrix texture and nothing else;
     * `Frustum.intersectsObject` computes `boundingSphere` the first time it
     * needs one and then keeps it forever. A batch whose instances move — under
     * physics, a script, or a gizmo drag — is culled against where they used to
     * be, and the whole field disappears at once.
     *
     * `perObjectFrustumCulled` is the culling worth having anyway: it recomputes
     * each instance's bounds every frame, so the object-level test was only ever
     * repeating it against a cached answer.
     */
    batched.frustumCulled = false;
    batched.name = `Batch(${members.length})`;

    const group: BatchGroup = {
      mesh: batched,
      geometryId: batched.addGeometry(first.geometry),
      members: [],
      bySlot: new Map(),
    };
    for (const { mesh } of members) this.join(group, mesh);
    this.ctx.root.add(batched);
    this.batches.set(key, group);
  }

  private disposeBatch(key: string): void {
    const group = this.batches.get(key);
    if (!group) return;

    // Off screen now, freed later. `WebGPURenderer.render` returns a promise
    // the loop does not await, so a frame can still be encoding this object
    // when the next one decides to drop it — and a destroyed index buffer
    // reaches the pass as `setIndexBuffer: parameter 1 is not of type
    // GPUBuffer`, which is a crash rather than a dropped frame.
    group.mesh.removeFromParent();
    this.ctx.arena.retire(group.mesh);

    // Guarded for the same reason a refit's departures are: another group may
    // already have taken this mesh over in this very regroup.
    for (const member of group.members) this.handBack(group, member.mesh);
    this.batches.delete(key);
  }

  /**
   * The mesh a hit on a batch landed on: a batch is one `Object3D`, so a ray
   * names the group and an instance of it, and only the member that slot draws
   * knows whose it is and which way it is turned.
   */
  objectAt({ object, batchId }: Intersection): Object3D | undefined {
    if (batchId === undefined) return undefined;
    for (const group of this.batches.values()) if (group.mesh === object) return group.bySlot.get(batchId);
    return undefined;
  }

  dispose(): void {
    for (const key of [...this.batches.keys()]) this.disposeBatch(key);
  }
}

/** Each world's batches, by what its systems are handed. */
const made = new WeakMap<SystemContext, MeshBatcher>();

/** Where a mesh asks to be drawn with others like it, and a light says that it casts a shadow. */
export function batchesOf(ctx: SystemContext): MeshBatcher {
  return assertDefined(made.get(ctx), 'the "batches" drawing of this world');
}

export const batches = defineDrawing({
  id: fixedId('drawing', 'batches'),
  order: 30,
  create: (ctx) => {
    const batcher = new MeshBatcher(ctx);
    made.set(ctx, batcher);
    return batcher;
  },
});

/**
 * Copies into a batch the world matrix of each member placed again since the
 * last draw, and of each new one.
 *
 * At every draw, after the world was walked: physics and scripts move the
 * objects themselves rather than through the document, so nothing else would
 * say that anything moved. And only of those that moved, since `setMatrixAt`
 * has three send the whole texture of a batch's matrices again, 246 KB for a
 * field of three thousand: a level that stands still sends nothing.
 */
function writeMembers({ mesh, members }: BatchGroup): void {
  for (let i = 0; i < members.length; i += 1) {
    const member = members[i];
    if (member === undefined) continue;
    const { entity } = member;
    if (entity !== null && entity.placed === member.written) continue;
    mesh.setMatrixAt(member.slot, member.mesh.matrixWorld);
    if (entity !== null) member.written = entity.placed;
  }
}
