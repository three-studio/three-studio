import { assertDefined, type ComponentDoc } from '@three-studio/core';
import { isSeparator, type FieldSpec } from '../src/inspector/fields';
import { paneEntriesFor } from '../src/inspector/panes';
import { shapeOf } from '../src/inspector/signature';
import type { EditorRegistries } from '../src/registries';
import type { EditorServices } from '../src/services/services';

/** What a component's pane declares and shows, read without drawing it: what the tests of each type's pane hold it by. */
export function panesIn(registries: EditorRegistries, services: EditorServices) {
  const entriesOf = (component: ComponentDoc) => paneEntriesFor(registries, services, component).entries;
  return {
    /**
     * The rows a component's pane declares, without their functions, and without
     * `tunable`: written by hand, that was the pane's `live`, and `tunable` below
     * reads it row by row.
     */
    rows: (component: ComponentDoc): unknown =>
      JSON.parse(JSON.stringify(entriesOf(component), (key: string, value: unknown) => (key === 'tunable' ? undefined : value))),

    /** The labels of the rows a component shows, a rule as `—`. */
    shown: (component: ComponentDoc): string[] =>
      entriesOf(component).flatMap((entry) => {
        if (isSeparator(entry)) return ['—'];
        if (entry.visibleWhen && !entry.visibleWhen(component)) return [];
        return ['path' in entry ? entry.label : entry.title];
      }),

    /** The shape of a component's pane, as the panel computes it: another one is built again, the same one refreshed. */
    shape(component: ComponentDoc): string {
      const { key, entries } = paneEntriesFor(registries, services, component);
      return `${key}/${shapeOf(entries, component)}`;
    },

    /** How many field rows a component's pane gives, and how many of them tune the running game in Play. */
    tunable(component: ComponentDoc): { rows: number; tunable: number } {
      const fields = entriesOf(component).flatMap((entry) => ('path' in entry ? [entry] : []));
      return { rows: fields.length, tunable: fields.filter((field) => field.tunable === true).length };
    },

    /** The row of the field at this path. */
    row(component: ComponentDoc, field: string): FieldSpec {
      const found = entriesOf(component).find((entry): entry is FieldSpec => 'path' in entry && entry.path.join('.') === field);
      return assertDefined(found, `the row of ${field}`);
    },
  };
}
