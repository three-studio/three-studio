import type { HeapProfiler } from 'node:inspector';
import { Session } from 'node:inspector/promises';
import { getHeapStatistics } from 'node:v8';

/** What V8 says of this process's heap: what code allocates, and what is left of it. */
export interface Heap {
  /**
   * What `work` allocates, freed since or not: a tree of the functions that
   * did, each byte charged to the compiled function it was allocated in. Its
   * root first.
   */
  sample(work: () => void): Promise<HeapProfiler.SamplingHeapProfileNode>;
  /** The bytes in use once collected twice: what a finalizer or a weak table lets go in the first goes in the second. */
  used(): Promise<number>;
}

/** Reads the heap through V8's own profiler, turned off once `read` is done. */
export async function withHeap<T>(read: (heap: Heap) => Promise<T>): Promise<T> {
  const session = new Session();
  session.connect();
  try {
    await session.post('HeapProfiler.enable');
    return await read({
      async sample(work) {
        await session.post('HeapProfiler.startSampling', {
          samplingInterval: 64,
          includeObjectsCollectedByMajorGC: true,
          includeObjectsCollectedByMinorGC: true,
        });
        work();
        const { profile } = await session.post('HeapProfiler.stopSampling');
        return profile.head;
      },
      async used() {
        await session.post('HeapProfiler.collectGarbage');
        await session.post('HeapProfiler.collectGarbage');
        return getHeapStatistics().used_heap_size;
      },
    });
  } finally {
    await session.post('HeapProfiler.disable');
    session.disconnect();
  }
}

/** Every node of a sample's tree, its root first. */
export function* nodesOf(node: HeapProfiler.SamplingHeapProfileNode): Generator<HeapProfiler.SamplingHeapProfileNode> {
  yield node;
  for (const child of node.children) yield* nodesOf(child);
}
