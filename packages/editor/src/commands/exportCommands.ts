import { ASSET_KINDS, fixedId, type AssetKind } from '@three-studio/core';
import type { BuildSize } from '@three-studio/host-api';
import { formatBytes } from '../import/preview/facts';
import { showInFileManagerLabel } from '../platform';
import { selectWindowUnsaved } from '../services/documents';
import type { ViewportServices } from '../viewport/viewportServices';
import { defineCommand, type Command } from './command';

/**
 * What each asset kind is called in the report.
 *
 * Total, so a kind added to the importers is a compile error here rather than a
 * row labelled `shader` among rows labelled properly.
 */
const KIND_LABELS: Record<AssetKind, string> = {
  model: 'Models',
  texture: 'Textures',
  audio: 'Audio',
  material: 'Materials',
  physicsMaterial: 'Physics materials',
  prefab: 'Prefabs',
  shader: 'Shaders',
  // Never in a build: scripts ship compiled, as the row below them.
  script: 'Script sources',
};

/**
 * Where the megabytes went, as a column that lines up.
 *
 * `Alert` renders `details` in a monospace block with whitespace preserved, so
 * padding is what makes this a table — and a table is what makes the question
 * answerable at a glance rather than by arithmetic.
 *
 * Biggest first, because the question is always which row to attack. Empty rows
 * are dropped: a build with no audio should not have to be read past a line
 * saying it has no audio.
 */
function breakdown(size: BuildSize): string {
  type Row = [label: string, bytes: number];

  const rows: Row[] = [
    ['Player', size.player],
    ['Scenes', size.scenes],
    ['Scripts', size.scripts],
  ];
  for (const kind of ASSET_KINDS) rows.push([KIND_LABELS[kind], size.assets[kind]]);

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

/**
 * Said first among the build's warnings when the window held edits that were
 * not on disk.
 *
 * The export reads the project off disk, as a build has to — it is what makes
 * one reproducible — and it never saves on the author's behalf. So an edit made
 * since the last save is simply not in the build, and a build that does not
 * look like the editor is the one surprise worth a sentence.
 */
const UNSAVED_WARNING =
  'This window has unsaved changes. The build was made from the saved files: save, then package again to include them.';

/**
 * Produces a build, reporting through a toast.
 *
 * **No profile argument, and losing it was the point.** `PackageDialog` used to
 * pass the id it had selected, after writing `active: activeId` to disk — and
 * its own comment says why it writes first: "a build must be reproducible from
 * what is on disk, not from what happened to be typed into a dialog that is
 * about to close". Passing the id afterwards replayed the dialog's value over
 * the file that had just been written for exactly that reason. The main process
 * re-reads the project and falls back to `settings.build.active`, which is now
 * the one thing that decides.
 *
 * One toast for the whole run rather than one per phase: the running message
 * becomes the result, so the corner does not fill with a history of a single
 * action. The success carries a shortcut to the folder — a shortcut, not the
 * only way there, since the path is also in the message.
 */
export function exportProject({ host, notifications, documents }: ViewportServices): void {
  // Asked as the export starts, which is when it reads the project.
  const unsaved = selectWindowUnsaved(documents.store.getState());
  const id = notifications.push({
    kind: 'progress',
    title: 'Packaging…',
    description: 'Preparing',
    progress: 0,
  });

  const stopListening = host.build.onProgress((progress) => {
    notifications.update(id, {
      description: progress.step,
      progress: progress.fraction,
    });
  });

  void host.build
    .export()
    .then((result) => {
      const warnings = unsaved ? [UNSAVED_WARNING, ...result.warnings] : result.warnings;
      // Size first: it is the first thing anyone looks at, and the counts are
      // what it is made of.
      const counts = [
        formatBytes(result.size.total),
        `${result.sceneCount} scene${result.sceneCount === 1 ? '' : 's'}`,
        `${result.assetCount} asset${result.assetCount === 1 ? '' : 's'}`,
        `${result.scriptCount} script${result.scriptCount === 1 ? '' : 's'}`,
      ].join(' · ');

      // The breakdown and the folder, with any warnings above them: a warning
      // is why the disclosure opens itself, and the report is why it is worth
      // opening when there is none.
      const report = [breakdown(result.size), '', result.outputDir].join('\n');

      notifications.update(id, {
        kind: warnings.length > 0 ? 'warning' : 'success',
        title: warnings.length > 0 ? 'Packaged with warnings' : 'Packaged',
        description: counts,
        progress: undefined,
        details: warnings.length > 0 ? `${warnings.join('\n')}\n\n${report}` : report,
        detailsOpen: warnings.length > 0,
        actions: [
          {
            label: showInFileManagerLabel(host.platform),
            primary: true,
            onClick: () => void host.build.revealOutput(result.outputDir),
          },
        ],
      });
    })
    .catch((cause: unknown) => {
      const message = cause instanceof Error ? cause.message : String(cause);
      notifications.update(id, {
        kind: 'error',
        title: 'Packaging failed',
        // The first line is the message; the rest is usually an IPC wrapper,
        // which belongs behind the disclosure rather than in the title.
        description: message.split('\n')[0],
        progress: undefined,
        details: message,
        detailsOpen: false,
        actions: [],
      });
    })
    .finally(stopListening);
}

/*
 * One gesture, one family — see the note in `modelCommands.ts` for why a module
 * rather than a line in another table.
 */
export const runExport = defineCommand({
  id: fixedId('command', 'runExport'),
  /*
   * Not `Package…`, which it was called while the dialog had no command: in the
   * palette that name now belongs to `packageProject`, which opens the dialog as
   * File ▸ Package… does. Two rows of one name, one building at once and one
   * asking first, left the reader to guess which ran — and the ellipsis promised
   * a question this gesture never asks.
   */
  label: () => 'Package with Active Profile',
  // The build reads the project off disk, so there has to be one open. The
  // main process refuses without it; saying so here greys the entry instead.
  can: (ctx) => ctx.services.project.store.getState().summary !== null,
  run: (ctx) => exportProject(ctx.services),
});

export const EXPORT_COMMANDS: readonly Command[] = [
  runExport,
];
