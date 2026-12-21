import { createEmptyScene } from '@three-studio/core';
import { isSeparator } from '../inspector/fields';
import { PaneBinder } from '../inspector/PaneBinder';
import type { SchemaRows } from '../inspector/derivePane';
import { shapeOf } from '../inspector/signature';
import { readPath } from '../inspector/target';

/**
 * Renders the rows an asset kind's settings derive (`deriveRows`), and hands
 * back what is edited.
 *
 * Bound by the Inspector's own binder, so a kind's settings look and behave as
 * a component's fields do. Built for the rows shown with the settings as they
 * stand: the caller builds it again when `signature` changes — another variant,
 * a row shown or hidden — and pulls new values in with `adopt` otherwise.
 *
 * What an edit hands back is a plain record: the caller decodes it by the
 * kind, which is what makes it settings again.
 */
export class ImportSettingsPane {
  private readonly binder: PaneBinder;

  constructor(
    container: HTMLElement,
    rows: SchemaRows,
    private settings: object,
    private readonly onChange: (settings: Record<string, unknown>) => void,
  ) {
    // No plugins: a kind's settings are numbers, toggles and choices, and none
    // of the controls those need is a hand-written one. Nor a scene: no row of
    // a kind's settings lists entities.
    this.binder = new PaneBinder(container, [], () => createEmptyScene());
    for (const row of rows.entries) {
      if (isSeparator(row)) {
        this.binder.pane.addBlade({ view: 'separator' });
        continue;
      }
      if (row.visibleWhen && !row.visibleWhen(settings)) continue;
      this.binder.bind(this.binder.pane, row, {
        read: () => readPath(this.settings, row.path),
        write: (value) => {
          const next = withValueAt(this.settings, row.path, value);
          this.settings = next;
          this.onChange(next);
        },
      });
    }
  }

  /** Pulls new values in without rebuilding, after "Fit to 1 m" or "Reset". */
  adopt(settings: object): void {
    this.settings = settings;
    this.binder.refresh();
  }

  dispose(): void {
    this.binder.dispose();
  }
}

/** What decides the pane's rows: the rows derived, then which of them show. */
export function settingsSignature(rows: SchemaRows, settings: object): string {
  return `${rows.key}/${shapeOf(rows.entries, settings)}`;
}

/** A copy of `value` with `path` holding `held`, each record on the way copied. */
function withValueAt(value: object, path: readonly string[], held: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value };
  const [key, ...rest] = path;
  if (key === undefined) return out;
  const inner = Reflect.get(value, key);
  out[key] = rest.length === 0 || typeof inner !== 'object' || inner === null ? held : withValueAt(inner, rest, held);
  return out;
}
