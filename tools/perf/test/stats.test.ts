import { describe, expect, it } from 'vitest';
import { frameStats, longestInside, median, percentile } from '../report/stats';

describe('the statistics a run is judged on', () => {
  it('takes the middle value of an odd count', () => {
    expect(median([5, 1, 3])).toBe(3);
  });

  it('takes the mean of the two middle values of an even count', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('reads a metric over three launches as their median, so one outlier moves nothing', () => {
    expect(median([12.1, 31.7, 11.8])).toBe(12.1);
  });

  it('reads p95 by nearest rank: the smallest value at or above 95 % of them', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(hundred, 95)).toBe(95);
    expect(percentile([10, 20, 30], 95)).toBe(30);
    expect(percentile([7], 95)).toBe(7);
  });

  it('summarises frame deltas', () => {
    expect(frameStats([8, 9, 10, 30, 9])).toEqual({ median: 9, p95: 30, max: 30 });
  });

  it('refuses to summarise nothing', () => {
    expect(() => median([])).toThrow();
    expect(() => percentile([], 95)).toThrow();
  });
});

describe('the longest animation frame of a window', () => {
  // [start, duration] pairs, as the page reads them from its buffer.
  const frames = [100, 80, 900, 300, 1500, 120, 2600, 500];

  it('is the longest whose start lies inside the window', () => {
    expect(longestInside(frames, { from: 0, to: 2000 })).toEqual({ longestMs: 300, inside: 3 });
  });

  it('counts a frame under way when it opens, for what is left of it', () => {
    // From 900 to 1200, opened on at 1000.
    expect(longestInside(frames, { from: 1000, to: 2000 })).toEqual({ longestMs: 200, inside: 2 });
  });

  it('reads one Play alike, whether its frame began just before the press or just after', () => {
    const pressedAt = 1000;
    const play = (began: number): number =>
      longestInside([began, 131, 1133, 58], { from: pressedAt, to: pressedAt + 190 }).longestMs;
    expect(play(1000.2)).toBe(131);
    expect(play(999.8)).toBeCloseTo(130.8);
  });

  it('leaves out a frame over before it opens, and one that starts after it closes', () => {
    expect(longestInside(frames, { from: 1200, to: 2000 })).toEqual({ longestMs: 120, inside: 1 });
  });

  it('is zero when no long frame happened', () => {
    expect(longestInside(frames, { from: 3100, to: 4000 })).toEqual({ longestMs: 0, inside: 0 });
  });

  it('refuses an odd list, which is not pairs', () => {
    expect(() => longestInside([1, 2, 3], { from: 0, to: 10 })).toThrow();
  });
});

