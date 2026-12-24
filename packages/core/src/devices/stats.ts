import { formatBytes, formatCount } from '../format';
import type { DeviceStats } from './protocol';

/*
 * A device's numbers, in words: the row the editor shows for it, and the
 * corner the device draws them in when asked, write them here, so that the two
 * never disagree on what a phone just measured.
 *
 * Imports nothing but a type and `format.ts`, which imports nothing, for the
 * reason `protocol.ts` gives: the client a phone runs takes this file by its
 * path, and must not bring the rest of core with it.
 */

/** What a row and the device's overlay say, a line each. */
export interface DescribedDeviceStats {
  /** `58 fps · p95 21 ms`: how smoothly it runs. */
  pace: string;
  /** `142 draws · 85.2k tris`: what one frame draws — the start of `scene`, for a row's one line. */
  draws: string;
  /** `142 draws · 85.2k tris · 31 textures · 189 MB`: what one frame costs. */
  scene: string;
  /** `drawn at 2× · 786×1704`: how many pixels it draws. */
  pixels: string;
}

function counted(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

export function describeDeviceStats(stats: DeviceStats): DescribedDeviceStats {
  const draws = `${counted(stats.drawCalls, 'draw', 'draws')} · ${formatCount(stats.triangles)} tris`;
  return {
    // A tenth of a millisecond is what tells 16.7 from 16 — two refresh rates.
    pace: `${stats.fps} fps · p95 ${Number(stats.p95.toFixed(1))} ms`,
    draws,
    scene: [
      draws,
      counted(stats.textures, 'texture', 'textures'),
      formatBytes(stats.gpuMemory),
    ].join(' · '),
    // Android's ratios are not always halves: 2.625 is a common one.
    pixels: `drawn at ${Number(stats.pixelRatio.toFixed(2))}× · ${stats.width}×${stats.height}`,
  };
}
