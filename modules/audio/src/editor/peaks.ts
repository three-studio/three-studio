import { clipLoader } from '@three-studio/audio/runtime';
import type { AssetId } from '@three-studio/core';
import type { AssetCache } from '@three-studio/runtime';
import { peaksOf } from './waveform';

/**
 * How finely a clip is measured, once, whatever size it is later drawn at.
 *
 * A tile is never wider than a couple of hundred pixels and draws one bar per
 * three of them, so 512 is comfortably more than any fold will ask for, and
 * `drawPeaks` folds down without lying. Two kilobytes per asset, against the
 * tens of megabytes the buffer it came from occupied.
 */
const RESOLUTION = 512;

/**
 * A clip's shape, measured once and kept, so the Project panel can draw it.
 *
 * The decode is the whole cost here and it is not small — it is the number
 * `clipLoader` puts in its warning when an asset asks to stream. The clip is
 * held for the measure alone, then given back to the project's cache, which
 * keeps what fits its budget for an audition or a Play; what stays here is
 * `RESOLUTION` floats. The map therefore grows with the number of *audio assets
 * the panel has shown*, at two kilobytes each, and never with their length: a
 * thousand sounds is two megabytes, which is a size worth not thinking about.
 */
export class ClipPeaks {
  /**
   * Doubles as the in-flight record and as the cache.
   *
   * One entry per asset means the six tiles that scroll into view together
   * measure once between them rather than six times, and it means the answer is
   * already there when the same folder is opened again.
   */
  private readonly entries = new Map<AssetId, Promise<Float32Array | null>>();

  constructor(private readonly assets: AssetCache) {}

  /** `null` for a clip that cannot be read or cannot be decoded, and the caller draws its icon. */
  peaks(assetId: AssetId): Promise<Float32Array | null> {
    const existing = this.entries.get(assetId);
    if (existing) return existing;
    const pending = this.measure(assetId);
    this.entries.set(assetId, pending);
    return pending;
  }

  /** Forgets one asset, for a file replaced on disk under the id it already had. */
  invalidate(assetId: AssetId): void {
    this.entries.delete(assetId);
  }

  private async measure(assetId: AssetId): Promise<Float32Array | null> {
    const { value, dispose } = this.assets.hold(clipLoader, assetId);
    try {
      const clip = await value;
      if (clip !== null) return peaksOf(clip, RESOLUTION);
      // Not remembered here: whether the file is worth reading again is the
      // cache's to know, and the next look asks it.
      this.entries.delete(assetId);
      return null;
    } finally {
      dispose();
    }
  }
}
