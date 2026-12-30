/*
 * How a size and a count are written, everywhere one is shown.
 *
 * A leaf, and to stay one: a script a page runs beside the game may write with
 * it, and carries whatever this imports.
 */

const SIZES = ['kB', 'MB', 'GB'] as const;

/** `1.2 MB`. In thousands, as every file manager reports it, and a tenth below ten. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  let value = bytes / 1000;
  let unit = 0;
  // Rounded first, so that 999 999 reads `1.0 MB`, not `1000 kB`.
  while (Math.round(value) >= 1000 && unit < SIZES.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${SIZES[unit]}`;
}

const COUNTS = [
  [1e6, 'M'],
  [1e3, 'k'],
] as const;

/**
 * A count as a row has room for it: up to 999 as it is, then `1k`, `85.2k`,
 * `1.25M`. Three digits are as many as anyone reads in a glance, and a
 * trailing zero says nothing.
 */
export function formatCount(count: number): string {
  for (const [size, unit] of COUNTS) {
    // Rounded first, so that 999 999 reads `1M`, not `1000k`.
    const value = Number((count / size).toPrecision(3));
    if (value >= 1) return `${value}${unit}`;
  }
  return String(count);
}
