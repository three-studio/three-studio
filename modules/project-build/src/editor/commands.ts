import { fixedId, formatBytes, type CoreRegistries } from '@three-studio/core';
import {
  defineCommand,
  ipcErrorMessage,
  selectWindowUnsaved,
  showInFileManagerLabel,
  type Command,
  type EditorServices,
} from '@three-studio/editor';
import { callHost, listenHost } from '@three-studio/host-api';
import { BUILD_CHANNELS, BUILD_EVENTS, buildReport } from '@three-studio/project-build/host-api';
import { buildDialog } from './dialog/BuildDialog';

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
 * **No profile argument, and losing it was the point.** The dialog used to
 * pass the id it had selected, after writing `active: activeId` to disk — and
 * its own comment says why it wrote first: "a build must be reproducible from
 * what is on disk, not from what happened to be typed into a dialog that is
 * about to close". Passing the id afterwards replayed the dialog's value over
 * the file that had just been written for exactly that reason. The main process
 * re-reads the project and runs its `project-build.activeProfile`, which is now
 * the one thing that decides.
 *
 * One toast for the whole run rather than one per phase: the running message
 * becomes the result, so the corner does not fill with a history of a single
 * action. The success carries a shortcut to the folder — a shortcut, not the
 * only way there, since the path is also in the message.
 */
export function exportProject(registries: CoreRegistries, { host, notifications, documents }: Pick<EditorServices, 'host' | 'notifications' | 'documents'>): void {
  // Asked as the export starts, which is when it reads the project.
  const unsaved = selectWindowUnsaved(documents.store.getState());
  const id = notifications.push({
    kind: 'progress',
    title: 'Packaging…',
    description: 'Preparing',
    progress: 0,
  });

  const stopListening = listenHost(host, BUILD_EVENTS.progress, (progress) => {
    notifications.update(id, {
      description: progress.step,
      progress: progress.fraction,
    });
  });

  void callHost(host, BUILD_CHANNELS.run)
    .then((result) => {
      const warnings = unsaved ? [UNSAVED_WARNING, ...result.warnings] : result.warnings;
      // Size first: it is the first thing anyone looks at, and the counts are
      // what it is made of.
      const counts = [
        formatBytes(result.size.total),
        `${result.sceneCount} scene${result.sceneCount === 1 ? '' : 's'}`,
        `${result.assetCount} asset${result.assetCount === 1 ? '' : 's'}`,
      ].join(' · ');

      // The build's report and its folder, with any warnings above them: a
      // warning is why the disclosure opens itself, and the report is why it is
      // worth opening when there is none.
      const report = [buildReport(registries.assetKinds, result), '', result.outputDir].join('\n');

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
            onClick: () => void callHost(host, BUILD_CHANNELS.reveal, result.profile.id),
          },
        ],
      });
    })
    .catch((cause: unknown) => {
      const message = ipcErrorMessage(cause);
      notifications.update(id, {
        kind: 'error',
        title: 'Packaging failed',
        // The first line says what refused it; the rest, a script's errors with
        // the line of each, belongs behind the disclosure.
        description: message.split('\n')[0],
        progress: undefined,
        details: message,
        detailsOpen: false,
        actions: [],
      });
    })
    .finally(stopListening);
}

export const openBuild = defineCommand({
  id: fixedId('command', 'project-build.open'),
  label: () => 'Package…',
  can: () => true,
  run: (ctx) => ctx.services.ui.openDialog(buildDialog(() => exportProject(ctx.registries, ctx.services))),
});

export const runBuild = defineCommand({
  id: fixedId('command', 'project-build.run'),
  /*
   * Not `Package…`, which it was called while the dialog had no command: in the
   * palette that name now belongs to `openBuild`, which opens the dialog as
   * File ▸ Package… does. Two rows of one name, one building at once and one
   * asking first, left the reader to guess which ran — and the ellipsis promised
   * a question this gesture never asks.
   */
  label: () => 'Package with Active Profile',
  // The build reads the project off disk, so there has to be one open. The
  // main process refuses without it; saying so here greys the entry instead.
  can: (ctx) => ctx.services.project.store.getState().summary !== null,
  run: (ctx) => exportProject(ctx.registries, ctx.services),
});

export const BUILD_COMMANDS: readonly Command[] = [openBuild, runBuild];
