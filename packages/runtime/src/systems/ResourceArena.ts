import type { Disposable } from '@three-studio/core';
import type { BufferGeometry } from 'three/webgpu';

/**
 * The geometries of a world's builds, and when what any of them held on the GPU
 * is actually freed.
 *
 * One owner and one policy, which is what this used to lack: "who frees this,
 * and when" had to be reassembled from four places of the binder every time it
 * mattered — and it mattered for two of the twelve bugs.
 *
 * A geometry is held by every mesh of its shape and freed when the last one lets
 * go. A thousand instances of one prefab used to mean a thousand copies of the
 * same box: the reference model was chosen precisely so they would not be, and
 * the saving stopped at the document. Counted rather than kept for ever: a
 * geometry is only cheap while something needs it.
 *
 * **The queue is paced on the frame, never on the sync.** That is the cadence, and the
 * comment it replaced claimed the queue was "a frame old now" — true only if
 * syncs come one per frame, which two paths break in opposite directions.
 * The editor's asset refresh fires `onMaterialsChanged` then `onPrefabsChanged` back
 * to back and each syncs, so one sync retired and the next freed **in the same
 * microtask with no render between them** — the crash this queue exists to
 * prevent. And a sync that finds nothing dirty returns early, so anything
 * retired just before pressing Play stayed resident for the whole session.
 */
export class ResourceArena {
  /** By what shapes it, and how many draw it. */
  private readonly geometries = new Map<string, { readonly geometry: BufferGeometry; refs: number }>();
  /** GPU objects waiting for the frame that may still be holding them. */
  private readonly retired: Disposable[] = [];

  /** The geometry `key` shapes, made for the first that asks. Each gives it back once, by its key. */
  geometry(key: string, make: () => BufferGeometry): BufferGeometry {
    const held = this.geometries.get(key);
    if (held !== undefined) {
      held.refs += 1;
      return held.geometry;
    }
    const geometry = make();
    this.geometries.set(key, { geometry, refs: 1 });
    return geometry;
  }

  releaseGeometry(key: string): void {
    const held = this.geometries.get(key);
    if (held === undefined) return;
    held.refs -= 1;
    if (held.refs > 0) return;
    this.geometries.delete(key);
    this.retire(held.geometry);
  }

  /**
   * Hands a resource over to be freed after the next rendered frame.
   *
   * Never `dispose()` directly from a sync: the frame being encoded may still
   * hold the buffer, and freeing it there is what surfaced as
   * `setIndexBuffer: parameter 1 is not of type GPUBuffer`.
   */
  retire(disposable: Disposable): void {
    this.retired.push(disposable);
  }

  /** Frees what the previous frame let go of. Called once per rendered frame. */
  flush(): void {
    // Indexed: this runs every frame, and an empty queue made an iterator.
    for (let i = 0; i < this.retired.length; i += 1) this.retired[i]?.dispose();
    this.retired.length = 0;
  }

  /** Distinct pooled resources, for tests and for the stats overlay. */
  get sizes(): { geometries: number } {
    return { geometries: this.geometries.size };
  }

  /**
   * Frees everything, geometries and queue alike.
   *
   * Last in `dispose()`, because everything above it retires rather than frees.
   * Nothing is rendering any more, so there is nothing left to wait for.
   */
  disposeAll(): void {
    for (const { geometry } of this.geometries.values()) this.retire(geometry);
    this.geometries.clear();
    this.flush();
  }
}
