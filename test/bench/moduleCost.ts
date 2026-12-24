import { setImmediate } from 'node:timers/promises';
import { noOverrides, type EntityId } from '@three-studio/core';
import { AssetCache, NULL_ASSET_RESOLVER, StudioTime, World, type RuntimeRegistries } from '@three-studio/runtime';
import { sceneWith } from '../../packages/core/test/fixtures';
import { nodesOf, withHeap, type Heap } from '../../packages/runtime/test/heap';
import { standInCanvas } from '../../packages/runtime/test/physics/rig';
import { baseScene, type ModuleBench } from './moduleBench';

/** What a module costs a world in Node: what the machine it is read on does not change. */
export interface ModuleCost {
  /** Bytes a frame allocates with nothing of the module's in the scene: ours, three's and a library's. */
  readonly atRest: number;
  /** The same with its units at work. */
  readonly atWork: number;
  /** Bytes of heap that a round of units, spawned then destroyed, leaves behind. */
  readonly keptByRound: number;
  /** What its library holds outside JS: at rest, then before the rounds and after them. */
  readonly held: { readonly atRest: number; readonly before: number; readonly after: number };
}

/** Units spawned and destroyed between two readings of the heap, `count` at a time: at least so many. */
const ROUND = 500;
const ROUNDS = 10;

/**
 * Frames run before each reading. A function called once a frame is compiled in
 * full after some ten thousand, and until then V8 boxes each fraction it hands
 * on, sixteen bytes: a frame at rest costs under a microsecond, so it is run
 * that often. At work, the functions that count run once for each unit.
 */
const WARM_AT_REST = 10_000;
const WARM_AT_WORK = 2000;

const FRAMES = 1000;

/** Frames read first, and what each may allocate for more to be: see `GLANCE` in `worldAllocations.test.ts`. */
const GLANCE = 30;
const TOO_MUCH_TO_SAMPLE = 200_000;

/** Reads what `bench` costs a world made from `registries`: at rest, at work, then given back. */
export async function costOf(registries: RuntimeRegistries, bench: ModuleBench): Promise<ModuleCost> {
  const world = await World.play({
    time: new StudioTime(),
    document: sceneWith(baseScene()),
    registries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: noOverrides(),
    element: standInCanvas().element,
    input: { keys: 'element' },
    ...bench.inNode?.(),
  });
  const held = (): number => bench.held?.(world) ?? 0;
  try {
    return await withHeap(async (heap) => {
      const atRest = await bytesPerFrame(heap, world, WARM_AT_REST);
      const heldAtRest = held();

      for (const template of bench.around?.() ?? []) world.spawn(template);
      await run(world, 2);
      const before = held();

      const units = spawnUnits(world, bench);
      await run(world, bench.settleFrames);
      const atWork = await bytesPerFrame(heap, world, WARM_AT_WORK);
      for (const id of units) world.destroy(id);

      const left: number[] = [];
      for (let round = 0; round < ROUNDS; round += 1) {
        for (let made = 0; made < ROUND; made += bench.count.node) {
          const units = spawnUnits(world, bench);
          await run(world, 2);
          for (const id of units) world.destroy(id);
          world.frame(world.fixedStep);
        }
        left.push(await heap.used());
      }
      return { atRest, atWork, keptByRound: keptByMost(left), held: { atRest: heldAtRest, before, after: held() } };
    });
  } finally {
    world.dispose();
  }
}

function spawnUnits(world: World, bench: ModuleBench): EntityId[] {
  return Array.from({ length: bench.count.node }, (_, index) => world.spawn(bench.unit(index))).filter((id) => id !== null);
}

/** Frames of one step each, with turns of the event loop between them: a clip decodes, a voice starts. */
async function run(world: World, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) {
    world.frame(world.fixedStep);
    if (frame % 10 === 0) await setImmediate();
  }
}

/**
 * What a frame allocates: the least of three readings, since code V8 has yet to
 * compile, or compiles again for being sampled, only ever adds to one.
 */
async function bytesPerFrame(heap: Heap, world: World, warm: number): Promise<number> {
  const step = world.fixedStep;
  const run = (frames: number): void => {
    for (let frame = 0; frame < frames; frame += 1) world.frame(step);
  };
  const read = async (frames: number): Promise<number> => {
    let bytes = 0;
    for (const { selfSize } of nodesOf(await heap.sample(() => run(frames)))) bytes += selfSize;
    return bytes / frames;
  };
  run(warm);
  const glance = await read(GLANCE);
  if (glance > TOO_MUCH_TO_SAMPLE) return glance;
  let least = Infinity;
  for (let reading = 0; reading < 3; reading += 1) {
    run(warm);
    least = Math.min(least, await read(FRAMES));
  }
  return least;
}

/**
 * What a round leaves in the heap, three rounds in four: a leak is in all of
 * them, where a table grown or code compiled late is in some.
 */
function keptByMost(readings: readonly number[]): number {
  const grown = readings.slice(1).map((reading, i) => reading - (readings[i] ?? reading));
  grown.sort((a, b) => a - b);
  return grown[grown.length >> 2] ?? 0;
}
