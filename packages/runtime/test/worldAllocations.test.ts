import { createCameraEntity, createLightEntity, createMeshEntity } from '@three-studio/core';
import type { HeapProfiler } from 'node:inspector';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Behaviour } from '../src/scripting/ScriptApi';
import { nodesOf, withHeap } from './heap';
import { builtInRegistries } from './registries';
import { standInForTheBrowser, takeTheBrowserBack, withScript, worldRigOn } from './worldRig';

/*
 * What a running world allocates per frame in this repository's own code.
 *
 * Garbage made every frame is paid for in collections, and a collection is a
 * frame the player sees stutter. three makes some of its own, which the
 * performance harness reports; what is held here is what the kernel writes:
 * every one of its subsystems at work on a scene that uses each of them, a
 * thousand boxes among them, sampled by V8's heap profiler once the scene has
 * settled, every byte charged to the function that allocated it. What a
 * feature allocates is its bench's to hold.
 *
 * A frame is read with what its draw asks of the world (`prepareDraw`); what
 * three does with it, on a device no test has, is the harness's to read.
 *
 * It is held to a budget rather than to zero because what is left is not ours
 * to write away: V8 boxes a fraction it passes to a function it did not
 * inline, sixteen bytes each time. The budget sits a little above what a frame
 * allocates today, so that a closure or an object made every frame breaks it.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** Frames sampled, once the scene has settled. */
const FRAMES = 3000;

/**
 * Frames sampled first. A frame of hundreds of kilobytes sampled over every
 * frame makes a profile past the longest string V8 can build, and swapped the
 * machine to a halt on its way, with 18 GB of swap. Such a frame fails here.
 */
const GLANCE = 30;

/** Bytes a frame may allocate in every function of ours. */
const BUDGET = 128;

/** The file of a package's or a module's source a script is, or null for anything else. */
function fileOf(url: string): string | null {
  const at = url.search(/\/(packages|modules)\/[^/]+\/src\//);
  return at < 0 ? null : url.slice(at + 1);
}

/** The bytes each function of ours allocated while sampled, the heaviest first. */
function allocations(head: HeapProfiler.SamplingHeapProfileNode): [where: string, bytes: number][] {
  const bytes = new Map<string, number>();
  for (const { callFrame, selfSize } of nodesOf(head)) {
    const file = fileOf(callFrame.url);
    if (file === null || selfSize === 0) continue;
    const where = `${file} ${callFrame.functionName || '(anonymous)'}`;
    bytes.set(where, (bytes.get(where) ?? 0) + selfSize);
  }
  return [...bytes].sort((a, b) => b[1] - a[1]);
}

describe('a running world', () => {
  it('allocates no more per frame than its budget', { timeout: 30_000 }, async () => {
    class Busy extends Behaviour {
      override onUpdate() {}
      override onFixedUpdate() {}
      override onLateUpdate() {}
    }
    // What a script does every frame through its façade, into fields it keeps:
    // none of it may make anything. The calls made at an event — a component
    // read or written, a send, a spawn — are outside the guarantee.
    class Facade extends Behaviour {
      private readonly where = { x: 0, y: 0, z: 0 };
      private readonly mouse = { x: 0, y: 0 };
      seen = 0;

      override onStart() {
        // Due after the last frame sampled: what a frame costs a script that waits.
        this.wait(3600, () => {});
      }

      override onUpdate(delta: number) {
        this.transform.rotation.y += delta;
        this.transform.getWorldPosition(this.where);
        this.input.consumeMouseDelta(this.mouse);
        if (this.entity.alive && this.world.entity(this.entity.id) === this.entity) this.seen += 1;
      }

      override onLateUpdate() {
        this.transform.position.x = Math.sin(this.time);
      }

      override onMessage() {}
    }
    const facade = withScript(createMeshEntity('sphere'), Facade);
    facade.entity.transform.position = [-6, 0.5, 0];
    const scripted = withScript(createMeshEntity('sphere'), Busy);
    // As a level's props are: drawn, batched, and still.
    const boxes = Array.from({ length: 1000 }, (_, i) => {
      const box = createMeshEntity('box');
      box.entity.transform.position = [(i % 32) * 1.5 - 23.25, 0.5, Math.floor(i / 32) * 1.5 - 23.25];
      return box;
    });
    const rig = await worldRigOn(builtInRegistries(), { batching: true })([
      scripted,
      facade,
      createCameraEntity(),
      createLightEntity('directional'),
      ...boxes,
    ]);
    const { world } = rig;
    const frame = (): void => {
      world.frame(world.fixedStep);
      world.prepareDraw();
    };

    // Settled: every function the frame calls compiled.
    for (let ran = 0; ran < 1000; ran += 1) frame();

    await withHeap(async (heap) => {
      /** The bytes a frame over `frames` sampled frames, and every site's. */
      const sample = async (frames: number) => {
        const head = await heap.sample(() => {
          for (let ran = 0; ran < frames; ran += 1) frame();
        });
        const sites = allocations(head);
        const perFrame = sites.reduce((sum, [, bytes]) => sum + bytes, 0) / frames;
        const report = sites.map(([where, bytes]) => `${(bytes / frames).toFixed(1)} B/frame  ${where}`).join('\n');
        return { perFrame, report };
      };

      const glance = await sample(GLANCE);
      expect(glance.perFrame, glance.report).toBeLessThan(4 * BUDGET);
      // Sampling moves what V8 inlines, and with it where a byte is charged:
      // the frames below are compiled again before they are sampled.
      for (let ran = 0; ran < 500; ran += 1) frame();

      const sampled = await sample(FRAMES);
      expect(sampled.perFrame, sampled.report).toBeLessThanOrEqual(BUDGET);
    });
  });
});
