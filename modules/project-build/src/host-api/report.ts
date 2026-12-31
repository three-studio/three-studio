import { formatBytes, type CoreRegistries } from '@three-studio/core';
import type { BuildSize, ExportResult } from './result';

/**
 * The report of an export, in the editor's toast and on the command line: where
 * the megabytes went, then the modules of the player it carries, each with what
 * asked for it — which is what to take out of a game that weighs too much.
 *
 * Both draw it in a monospace face with whitespace preserved, so padding is what
 * makes these tables.
 */
export function buildReport(kinds: CoreRegistries['assetKinds'], { size, modules }: Pick<ExportResult, 'size' | 'modules'>): string {
  const ids = Math.max(0, ...modules.map(({ id }) => id.length));
  const asked = modules.map(({ id, because }) => `${id.padEnd(ids)}  ${because}`);
  return [sizeTable(kinds, size), ...(asked.length > 0 ? ['', ...asked] : [])].join('\n');
}

/**
 * What weighs what, as a column that lines up: a table makes the question
 * answerable at a glance rather than by arithmetic.
 *
 * Biggest first, because the question is always which row to attack. Empty rows
 * are dropped: a build with no audio should not have to be read past a line
 * saying it has no audio. An asset row per registered kind, by its plural: the
 * compiled scripts are the Scripts row.
 */
function sizeTable(kinds: CoreRegistries['assetKinds'], size: BuildSize): string {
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
