import { formatBytes, type CoreRegistries } from '@three-studio/core';
import type { BuildSize } from './bridge';

/**
 * Where the megabytes went, as a column that lines up: the report of an export,
 * in the editor's toast and on the command line.
 *
 * Both draw it in a monospace face with whitespace preserved, so padding is what
 * makes this a table — and a table is what makes the question answerable at a
 * glance rather than by arithmetic.
 *
 * Biggest first, because the question is always which row to attack. Empty rows
 * are dropped: a build with no audio should not have to be read past a line
 * saying it has no audio. An asset row per registered kind, by its plural: the
 * compiled scripts are the Scripts row.
 */
export function buildSizeTable(kinds: CoreRegistries['assetKinds'], size: BuildSize): string {
  type Row = [label: string, bytes: number];

  const rows: Row[] = [
    ['Player', size.player],
    ['Scenes', size.scenes],
  ];
  for (const kind of kinds.values()) rows.push([kind.plural, size.assets[kind.id] ?? 0]);

  const shown = rows.filter(([, bytes]) => bytes > 0).sort(([, a], [, b]) => b - a);
  shown.push(['Total', size.total]);

  const labels = Math.max(...shown.map(([label]) => label.length));
  const width = Math.max(...shown.map(([, bytes]) => formatBytes(bytes).length));
  const lines = shown.map(([label, bytes]) => `${label.padEnd(labels)}  ${formatBytes(bytes).padStart(width)}`);
  // A rule above the total, so the eye stops there rather than reading it as
  // one more category.
  lines.splice(lines.length - 1, 0, '-'.repeat(labels + 2 + width));
  return lines.join('\n');
}
