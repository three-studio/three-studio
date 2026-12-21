import type { AssetSettings } from '@three-studio/core';

/**
 * What reading a file told the preview, for the dialog around it.
 *
 * Produced by the preview rather than by a probe of its own: a model's triangle
 * count cannot be had without opening the file, and once it is open there is a
 * picture to draw. One load, two answers. Functions of the settings, because
 * what is worth saying moves with them: a model's bounds, read at the draft's
 * scale, are the answer to the question its author has — "27.5 m at ×0.01",
 * where 2746 units is only a number.
 */
export interface PreviewFacts {
  /** The lines above the settings: the first beside the file's name, the rest under it. */
  describe(settings: AssetSettings): readonly string[];
  /**
   * What reading the file adds to its settings, applied once when the preview
   * opens: a clip's length, channels and rate. The renderer is the only thing
   * in the app that can read them — there is no `decodeAudioData` under Node,
   * for the main to sniff them as it sniffs an Ultra HDR marker —, and the
   * Project panel's line shows them.
   */
  settle?(settings: AssetSettings): AssetSettings;
  /** Buttons it offers under the settings: "Fit to 1 m", from the model's bounds. */
  readonly actions?: readonly PreviewAction[];
}

export interface PreviewAction {
  readonly label: string;
  apply(settings: AssetSettings): AssetSettings;
}

/** `1.2 MB`. Decimal, as every file manager reports it. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** `48k` rather than `48213`, which nobody reads at a glance. */
export function formatCount(value: number): string {
  if (value < 1000) return `${value}`;
  if (value < 1_000_000) return `${Math.round(value / 100) / 10}k`;
  return `${Math.round(value / 100_000) / 10}M`;
}

export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${`${whole % 60}`.padStart(2, '0')}`;
}

/** Enough precision to tell 2746 from 27.46 without a wall of decimals. */
export function formatUnits(value: number): string {
  if (value === 0) return '0';
  if (value >= 100) return `${Math.round(value)}`;
  if (value >= 1) return value.toFixed(1);
  return value.toPrecision(2);
}
