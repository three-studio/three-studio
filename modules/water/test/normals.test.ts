import { describe, expect, it } from 'vitest';
import { waterNormals } from '../src/runtime/normals';

/*
 * The map a water surface ripples by until it is given one: what it was when it
 * was written, a cosine at a time, to the byte.
 */

/** The map as it was first made: each wave's slope computed at each texel. */
function eachTexelComputed(): Uint8Array {
  const waves = [
    [1, 2, 1, 0],
    [3, 1, 0.6, 1.7],
    [2, 5, 0.4, 3.1],
    [5, 3, 0.3, 0.6],
    [7, 6, 0.18, 2.2],
    [11, 9, 0.1, 4.4],
  ] as const;
  const data = new Uint8Array(256 * 256 * 4);
  const step = (2 * Math.PI) / 256;
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      let [dx, dy] = [0, 0];
      for (const [fx, fy, amplitude, phase] of waves) {
        const slope = amplitude * Math.cos((fx * x + fy * y) * step + phase);
        dx += slope * fx;
        dy += slope * fy;
      }
      const [nx, ny] = [-dx * 0.35, -dy * 0.35];
      const length = Math.hypot(nx, ny, 1);
      data.set(
        [((nx / length) * 0.5 + 0.5) * 255, ((ny / length) * 0.5 + 0.5) * 255, (1 / length) * 255, 255].map(Math.round),
        (y * 256 + x) * 4,
      );
    }
  }
  return data;
}

describe('the built-in normal map', () => {
  it('is, to the byte, the one whose every texel is computed', () => {
    expect(Buffer.compare(Buffer.from(waterNormals()), Buffer.from(eachTexelComputed()))).toBe(0);
  });
});
