import type { DecodePath, Decoded } from '../decoded';
import { planValue, type FieldValue, type SchemaField } from '../fieldSchema';
import type { SceneId, SettingId, SettingsCategoryId } from '../ids';

/*
 * A setting, defined once and read by its handle.
 *
 * Settings used to be sections of interfaces — `RenderingSettings`,
 * `PhysicsSettings`, a device file's own — each with a factory, a hand-written
 * decoder and a page of Project Settings drawn field by field, so a setting
 * was said four times and a module could add none. A setting is now one
 * definition, as a component type is: a field of the schema says its kind,
 * its default and its row; the owner's `activate` registers it; code reads it
 * by importing the definition and asking a `SettingsValues` for it, never by
 * the text of its id.
 */

/**
 * Where a setting is stored and who it follows: the project's, in
 * `project.json`, shared by everyone who opens it; the application's, in Three
 * Studio's own `settings.json`, this person's on this computer.
 */
export type SettingScope = 'project' | 'application';

/** What a project setting is given to say what the project lacks of what it names. */
export interface NamedByProject {
  /** The scenes the project has. */
  readonly scenes: ReadonlySet<SceneId>;
  /** Another setting's value, for one that names an entry of it. */
  read<T>(setting: Setting<T>): T;
}

export interface Setting<T> {
  readonly id: SettingId;
  readonly scope: SettingScope;
  /** The page it is shown on. */
  readonly category: SettingsCategoryId;
  /** A heading on that page, above this setting's row and those after it that share it. */
  readonly section?: string;
  /** The row's help line. */
  readonly hint?: string;
  /** Its label, its default, its bounds, whether its row is shown. */
  readonly field: SchemaField;
  /** What it holds where nothing overrides it. Shared by every reader: never changed in place. */
  readonly default: T;
  /** Its field's decoding, then its `problem`: what a file, a message or a row hands it. */
  decode(value: unknown, path: DecodePath): Decoded<T>;
  /**
   * What its field cannot say — a table's rules, a port's range — or `null`.
   * A method rather than a property, so that a `Setting<number>` is a
   * `Setting<unknown>`: a method's parameter is compared both ways.
   */
  problem(value: T): string | null;
  /**
   * A sentence for each thing the value names and the project no longer has: a
   * scene deleted in the Finder. No `problem`, which would refuse the project:
   * whoever reads the value does without, and a check says it.
   */
  missing(value: T, project: NamedByProject): readonly string[];
}

/**
 * A setting, from its field. Throws on a default its field or its `problem`
 * refuses: a mistake in the code that wrote it, found the first time that code
 * is loaded, by any test.
 */
export function defineSetting<const F extends SchemaField>(spec: {
  readonly id: SettingId;
  readonly scope: SettingScope;
  readonly category: SettingsCategoryId;
  readonly section?: string;
  readonly hint?: string;
  readonly field: F;
  problem?(value: FieldValue<F>): string | null;
  missing?(value: FieldValue<F>, project: NamedByProject): readonly string[];
}): Setting<FieldValue<F>> {
  const plan = planValue(spec.field);
  const problem = (value: FieldValue<F>): string | null => spec.problem?.(value) ?? null;
  const refused = problem(plan.default);
  if (refused !== null) throw new Error(`The setting "${spec.id}" refuses its own default: ${refused}`);
  return {
    id: spec.id,
    scope: spec.scope,
    category: spec.category,
    ...(spec.section === undefined ? {} : { section: spec.section }),
    ...(spec.hint === undefined ? {} : { hint: spec.hint }),
    field: spec.field,
    default: plan.default,
    decode: (value, path) => {
      const decoded = plan.decode(value, path);
      if (!decoded.ok) return decoded;
      const why = problem(decoded.value);
      return why === null ? decoded : { ok: false, diagnostics: [{ code: 'field.invalid', message: why, path }] };
    },
    problem,
    missing: (value, project) => spec.missing?.(value, project) ?? [],
  };
}
