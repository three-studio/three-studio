import { createEmptyScene } from '@three-studio/core';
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
  ) {
    // No plugins: a schema's value here is numbers, toggles, colours and
    // choices, none of them a hand-written control. Nor a scene: no such row
    // lists entities.
    this.binder = new PaneBinder(container, [], () => createEmptyScene());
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
