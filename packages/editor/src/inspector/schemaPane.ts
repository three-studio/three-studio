import { createEmptyScene } from '@three-studio/core';
import type { TpPluginBundle } from 'tweakpane';
import type { SchemaRows } from './derivePane';
import { isSeparator } from './fields';
import { PaneBinder, type FieldIO } from './PaneBinder';
import { readPath } from './target';

/**
 * The rows a schema's value derives (`deriveRows`) — an asset's settings, a
 * material's values —, bound by the Inspector's own binder, so they look and
 * behave as a component's fields do.
 *
 * Built for the rows shown with the value as it stands: the caller builds it
 * again when the rows' signature changes — another variant, a row shown or
 * hidden — and pulls new values in with `refresh` otherwise. A row reads the
 * value at its path; where an edit goes is the caller's.
 */
export class SchemaPane {
  private readonly binder: PaneBinder;

  constructor(
    container: HTMLElement,
    rows: SchemaRows,
    subject: () => object,
    write: (row: { readonly path: readonly string[]; readonly label: string }, value: unknown, gesture: Parameters<FieldIO['write']>[1]) => void,
    /** The controls its rows need beyond Tweakpane's: a material's texture slots are asset fields. */
    plugins: readonly TpPluginBundle[],
  ) {
    // No scene: no such row lists entities.
    this.binder = new PaneBinder(container, plugins, () => createEmptyScene());
    const shown = subject();
    for (const row of rows.entries) {
      if (isSeparator(row)) {
        this.binder.pane.addBlade({ view: 'separator' });
        continue;
      }
      if (row.visibleWhen && !row.visibleWhen(shown)) continue;
      this.binder.bind(this.binder.pane, row, {
        read: () => readPath(subject(), row.path),
        // Through `edit`, so the refresh an edit causes is not taken for an edit again.
        write: (value, gesture) => this.binder.edit(() => write(row, value, gesture)),
      });
    }
  }

  refresh(): void {
    this.binder.refresh();
  }

  dispose(): void {
    this.binder.dispose();
  }
}
