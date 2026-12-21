import type { SchemaRows } from '../inspector/derivePane';
import { SchemaPane } from '../inspector/schemaPane';
import { shapeOf } from '../inspector/signature';

/**
 * A draft of an asset's settings, its rows derived from its kind's schema
 * (`deriveRows`): the import dialog's for a file, the Inspector's for an
 * imported asset. Hands back what is edited, a plain record: the caller decodes
 * it by the kind, which is what makes it settings again.
 */
export class SettingsPane {
  private readonly pane: SchemaPane;

  constructor(
    container: HTMLElement,
    rows: SchemaRows,
    private settings: object,
    onChange: (settings: Record<string, unknown>) => void,
  ) {
    // No plugins: a kind's settings are numbers, toggles and choices, none of
    // them a hand-written control.
    this.pane = new SchemaPane(
      container,
      rows,
      () => this.settings,
      (row, value) => {
        const next = withValueAt(this.settings, row.path, value);
        this.settings = next;
        onChange(next);
      },
      [],
    );
  }

  /** Pulls new values in without rebuilding, after "Fit to 1 m", "Reset" or "Revert". */
  adopt(settings: object): void {
    this.settings = settings;
    this.pane.refresh();
  }

  dispose(): void {
    this.pane.dispose();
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
