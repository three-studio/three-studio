import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FrameCost, frameCost, MISSED_START, oneWindow, readTwiceAtMost, threadSecondsOf } from '../scenarios/readings';

/*
 * A reading whose start the driver missed — the model already drawn when it
 * arrived — cannot say when the first frame came. It is refused, and the
 * launch made again once; a second miss is a failure, not a third try.
 */

describe('a reading that started late', () => {
  it('is made again once, and the second one kept', async () => {
    const attempts: number[] = [];
    const reading = await readTwiceAtMost('S1-geometry-1', async (attempt) => {
      attempts.push(attempt);
      return attempt === 1 ? MISSED_START : { firstFrameMs: 4200 };
    });
    expect(reading).toEqual({ firstFrameMs: 4200 });
    expect(attempts).toEqual([1, 2]);
  });

  it('fails on a second miss, naming the reading', async () => {
    await expect(readTwiceAtMost('S1-geometry-1', async () => MISSED_START)).rejects.toThrow(/S1-geometry-1/);
  });

  it('is kept at once when it started in time', async () => {
    const attempts: number[] = [];
    await readTwiceAtMost('S1-textures-2', async (attempt) => {
      attempts.push(attempt);
      return { firstFrameMs: 900 };
    });
    expect(attempts).toEqual([1]);
  });
});

describe('the window launches share', () => {
  const laptop = { innerWidth: 1512, innerHeight: 858, devicePixelRatio: 2 };

  it('is the one every launch saw', () => {
    expect(oneWindow('S7', [laptop, { ...laptop }, { ...laptop }])).toEqual(laptop);
  });

  it('refuses launches that saw two, since their work differs', () => {
    expect(() => oneWindow('S7', [laptop, { ...laptop, devicePixelRatio: 1 }])).toThrow(/S7/);
  });
});

/*
 * A frame is made by the page and drawn by the GPU, each at its own pace, and
 * the page waits only once the GPU has `ROOM` frames ahead of it. Both run here
 * on a clock of the test's, with the page function `frameCost` runs in a page.
 */
describe('what an uncapped frame costs', () => {
  const ROOM = 50;

  class FakeDevice {
    /** When the GPU is done with each frame it was given. */
    readonly finished: number[] = [];
    readonly queue = {
      onSubmittedWorkDone: (): Promise<void> => new Promise((done) => setTimeout(done, (this.finished.at(-1) ?? 0) - performance.now())),
    };
  }

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Reads a view whose page works `pageMs` a frame and whose GPU works `gpuMs`, `waiting` frames of the view before it still to draw. */
  async function costOf({ pageMs, gpuMs, waiting = 0 }: { pageMs: number; gpuMs: number; waiting?: number }): Promise<FrameCost> {
    const device = new FakeDevice();
    for (let n = 1; n <= waiting; n += 1) device.finished.push(performance.now() + n * gpuMs);
    let asked: (() => void)[] = [];
    let workedMs = 0;
    const draw = (): void => {
      const now = performance.now();
      const callbacks = asked;
      asked = [];
      for (const callback of callbacks) callback();
      workedMs += pageMs;
      device.finished.push(Math.max(device.finished.at(-1) ?? 0, now + pageMs) + gpuMs);
      setTimeout(draw, Math.max(pageMs, (device.finished.at(-ROOM) ?? 0) - now));
    };
    vi.stubGlobal('GPUDevice', FakeDevice);
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => asked.push(callback));
    vi.stubGlobal('window', { __studioServices: { viewport: { current: () => ({ renderer: { backend: { device } } }) } } });
    draw();

    const reading = frameCost({
      send: async (method, params) => {
        if (method === 'Performance.getMetrics') return { metrics: [{ name: 'ThreadTime', value: workedMs / 1000 }] };
        if (method !== 'Runtime.evaluate') return {};
        return { result: { value: await new Function(`return ${String(params?.['expression'])}`)() } };
      },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    return reading;
  }

  it('is the GPU’s pace when the page is faster, whether or not the page has yet been held back', async () => {
    // The first fills the GPU's room in 1.2 s and the second in 2.8: read by the page's clock, the slower page had the shorter frame.
    const [quick, quicker] = [await costOf({ pageMs: 7, gpuMs: 8 }), await costOf({ pageMs: 6, gpuMs: 8 })];
    expect(quick.frameMs).toBeCloseTo(8, 1);
    expect(quicker.frameMs).toBeCloseTo(8, 1);
  });

  it('is the page’s when the GPU is faster, whether or not the GPU is done with the view before', async () => {
    expect((await costOf({ pageMs: 9, gpuMs: 4 })).frameMs).toBeCloseTo(9, 1);
    expect((await costOf({ pageMs: 9, gpuMs: 8, waiting: ROOM })).frameMs).toBeCloseTo(9, 1);
  });

  it('says what the page works in a frame, its waits on the GPU left out', async () => {
    expect((await costOf({ pageMs: 2, gpuMs: 8 })).cpuMs).toBeCloseTo(2, 1);
    expect((await costOf({ pageMs: 9, gpuMs: 4 })).cpuMs).toBeCloseTo(9, 1);
  });

  it('reads the thread’s time the page’s own counters say', () => {
    const reply = { metrics: [{ name: 'Timestamp', value: 12.5 }, { name: 'ThreadTime', value: 1.25 }] };
    expect(threadSecondsOf(reply)).toBe(1.25);
    expect(() => threadSecondsOf({ metrics: [] })).toThrow(/ThreadTime/);
  });
});
