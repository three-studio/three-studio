import { setImmediate, setTimeout } from 'node:timers/promises';
import { noOverrides, type EntityId } from '@three-studio/core';
import { AssetCache, NULL_ASSET_RESOLVER, StudioTime, World, type RuntimeRegistries } from '@three-studio/runtime';
import { sceneWith } from '../../packages/core/test/fixtures';
import { nodesOf, withHeap, type Heap } from '../../packages/runtime/test/heap';
import { standInCanvas } from '../../packages/runtime/test/worldRig';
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

/**
 * Bytes a frame that are nothing: a fraction boxed once, and what sampling
 * leaves of its own. The smallest object made every frame is more.
 */
export const NOTHING = 16;

/** Readings at most, and between two the time V8's own threads need to compile, on a machine they share. */
const READINGS = 8;
const COMPILING_MS = 25;

/** Frames read first, and what each may allocate for more to be: see `GLANCE` in `worldAllocations.test.ts`. */
const GLANCE = 30;
const TOO_MUCH_TO_SAMPLE = 200_000;

/** Reads what `bench` costs a world made from `registries`: at rest, at work, then given back. */
export function costOf(registries: RuntimeRegistries, bench: ModuleBench): Promise<ModuleCost> {
  return inWorld(registries, bench, (world) => {
    const held = (): number => bench.held?.(world) ?? 0;
    return withHeap(async (heap) => {
      const atRest = await bytesPerFrame(heap, world, WARM_AT_REST, NOTHING);
      const heldAtRest = held();

      await surround(world, bench);
      await run(world, 2);
      const before = held();

      const units = spawnUnits(world, bench);
      await run(world, bench.settleFrames);
      const atWork = await bytesPerFrame(heap, world, WARM_AT_WORK, bench.bytesPerFrame);
      for (const id of units) world.destroy(id);

      const left: number[] = [];
      for (let round = 0; round < ROUNDS; round += 1) {
        for (let made = 0; made < ROUND; made += bench.count.node) {
          const units = spawnUnits(world, bench);
          await run(world, 2);
          for (const id of units) world.destroy(id);
          drawn(world);
        }
        left.push(await heap.used());
      }
      return { atRest, atWork, keptByRound: keptByMost(left), held: { atRest: heldAtRest, before, after: held() } };
    });
  });
}

/**
 * How many times longer ten times as many units may take to be destroyed: 9 to
 * 19 read for what costs each the same, some 40 and more for what walks the
 * others at each.
 */
export const LINEAR = 25;

/** The fewest units whose removal is timed: that of less is too short to read, or to show a walk of the others. */
const FEW = 300;

/** Times each is read at most, the least kept: a machine at work elsewhere only ever adds to one. */
const TIMES = 3;

/** How many times longer ten times as many units take to be destroyed: see `LINEAR`. */
export function removalGrowth(registries: RuntimeRegistries, bench: ModuleBench): Promise<number> {
  return inWorld(registries, bench, async (world) => {
    /** What destroying `count` units takes of this thread, which is not charged what the machine gives to others. */
    const timeOf = async (count: number): Promise<number> => {
      const units = spawnUnits(world, bench, count);
      await run(world, 1);
      const began = process.threadCpuUsage();
      for (const id of units) world.destroy(id);
      // The pass alone: a frame would first step what is going.
      world.reconcile();
      const { user, system } = process.threadCpuUsage(began);
      return user + system;
    };
    await surround(world, bench);
    const count = Math.max(FEW, bench.count.node);
    let [few, many] = [Infinity, Infinity];
    for (let time = 0; time < TIMES; time += 1) {
      many = Math.min(many, await timeOf(count * 10));
      few = Math.min(few, await timeOf(count));
      // Never on the first, whose code V8 has only begun to compile.
      if (time > 0 && many / few < LINEAR) break;
    }
    return many / few;
  });
}

/** What `measure` reads of a world in Play on the base scene, running what `registries` hold, then taken down. */
async function inWorld<T>(
  registries: RuntimeRegistries,
  bench: ModuleBench,
  measure: (world: World) => Promise<T>,
): Promise<T> {
  const half = bench.inNode?.();
  let world: World | null = null;
  try {
    world = await World.play({
      time: new StudioTime(),
      document: sceneWith(baseScene(registries)),
      registries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
      element: standInCanvas().element,
      input: { keys: 'element' },
      ...half?.options,
    });
    return await measure(world);
  } finally {
    world?.dispose();
    half?.dispose?.();
  }
}

/**
 * Spawns what the units need around them, once what simulates them has started,
 * as for a scene that holds them: started by the first unit, it would hold the
 * frames read.
 */
async function surround(world: World, bench: ModuleBench): Promise<void> {
  const around = bench.around?.() ?? [];
  await world.prepare(sceneWith([...around, bench.unit(0)]));
  for (const template of around) world.spawn(template);
}

function spawnUnits(world: World, bench: ModuleBench, count = bench.count.node): EntityId[] {
  return Array.from({ length: count }, (_, index) => world.spawn(bench.unit(index))).filter((id) => id !== null);
}

/** One step, and what its draw asks of the world; the draw itself takes a device, which the harness has. */
function drawn(world: World): void {
  world.frame(world.fixedStep);
  world.prepareDraw();
}

/** Frames of one step each, with turns of the event loop between them: a clip decodes, a voice starts. */
async function run(world: World, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) {
    drawn(world);
    if (frame % 10 === 0) await setImmediate();
  }
}

/**
 * What a frame allocates: the least of what is read, until it is no more than
 * `allowed`, since code V8 has yet to compile, or compiles again for being
 * sampled, only ever adds to a reading.
 */
async function bytesPerFrame(heap: Heap, world: World, warm: number, allowed: number): Promise<number> {
  const run = (frames: number): void => {
    for (let frame = 0; frame < frames; frame += 1) drawn(world);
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
  for (let reading = 0; reading < READINGS && least >= allowed; reading += 1) {
    if (reading > 0) await setTimeout(COMPILING_MS);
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
