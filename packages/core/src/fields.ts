import type { Vec2, Vec3 } from './scene/primitives';

/**
 * One editable value, described without saying how it is drawn.
 *
 * The vocabulary a script's *declaration* is written in — what a designer may
 * set per instance —, as opposed to the binding the inspector makes of it. A
 * type's own fields, a component's, a setting's or an asset kind's, are a
 * schema (`fieldSchema.ts`), whose leaves are written in these words.
 *
 * Dependency-free on purpose, and that is not incidental to where it lives:
 * `core` cannot import Tweakpane, React or three, so a declaration written here
 * can be read by anything, including — the day it exists — a component type
 * that ships from outside this repo.
 *
 * The tags are the ones user scripts already write (`boolean`, not `toggle`),
 * because those are compiled against by code this repo does not own. See
 * `RUNTIME_DTS` in the desktop app, which prints them into every project.
 */
export type FieldDef =
  | { type: 'number'; default?: number; min?: number; max?: number; step?: number; label?: string }
  | { type: 'boolean'; default?: boolean; label?: string }
  | { type: 'string'; default?: string; label?: string }
  | { type: 'color'; default?: string; label?: string }
  /**
   * Two or three numbers the author edits as a pad.
   *
   * `min`, `max` and `step` apply to every axis, because every declaration
   * there has ever been sets them the same on each — a per-axis form is a
   * shape to invent the day one differs.
   */
  | { type: 'vec2'; default?: Vec2; min?: number; max?: number; step?: number; label?: string }
  | { type: 'vec3'; default?: Vec3; min?: number; max?: number; step?: number; label?: string }
  | { type: 'enum'; options: readonly FieldOption[]; default?: string; label?: string }
  /** An entity picked in the scene; a script receives a live handle. */
  | { type: 'entity'; label?: string }
  /** An asset picked in the project; a script receives its id. */
  | { type: 'asset'; kind?: string; label?: string };

/**
 * A choice, as either spelling.
 *
 * A bare string is value and label at once, which is what a script writes and
 * what reads well when the value is already a word. An importer needs the two
 * apart — `srgb` shows as "sRGB (colour)" — and scripts are welcome to it.
 * Normalise with `fieldOptions` rather than testing for the shape again.
 */
export type FieldOption = string | { value: string; label: string };

/** Value and label for each choice, whichever way they were written. */
export function fieldOptions(
  options: readonly FieldOption[],
): readonly { value: string; label: string }[] {
  return options.map((option) =>
    typeof option === 'string' ? { value: option, label: option } : option,
  );
}
