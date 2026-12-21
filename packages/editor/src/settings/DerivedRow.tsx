import { conditionHolds, isRecord, variantDefaults, type SchemaField } from '@three-studio/core';
import { Field } from '@three-studio/ui';
import type { ReactNode } from 'react';

/*
 * A setting's row, derived from its field, in React with the kit's `Field`.
 *
 * Not the Inspector's derivation: that one binds a component through Tweakpane
 * with undo gestures and Play's tuning, none of which a draft has, and a page
 * mixes these rows with React drawers. Two renderers of one vocabulary, then:
 * a field kind added later is drawn by both or left to a drawer, and the
 * exhaustive switches below are where it is said.
 */

export const INPUT =
  'w-full rounded-xs border border-line-soft bg-surface-0 px-2 py-1 text-2xs text-ink outline-none focus:border-accent';

const AXES = ['X', 'Y', 'Z'] as const;

/** Whether a field has a derived row: an asset, an entity, a list and custom data are drawn by a drawer alone. */
export function hasDerivedRow(field: SchemaField): boolean {
  switch (field.type) {
    case 'boolean':
    case 'number':
    case 'string':
    case 'color':
    case 'enum':
    case 'vec2':
    case 'vec3':
    case 'object':
    case 'union':
      return true;
    case 'asset':
    case 'entity':
    case 'list':
    case 'custom':
      return false;
    default:
      return field satisfies never;
  }
}

/** Degrees as a person reads them, from radians as three does: rounded, so 15° is not 14.999999999999998. */
function degrees(radians: number): number {
  return Math.round(((radians * 180) / Math.PI) * 1e6) / 1e6;
}

/** What a number input shows: nothing for a value that is no number, which React would warn about. */
function numberText(value: unknown): number | '' {
  return typeof value === 'number' && Number.isFinite(value) ? value : '';
}

/** A vector's axes, each its value where it holds a number, else the field's default. */
function axesOf(value: unknown, fallback: readonly number[]): number[] {
  return fallback.map((axis, index) => {
    const own: unknown = Array.isArray(value) ? value[index] : undefined;
    return typeof own === 'number' ? own : axis;
  });
}

/** The control of a leaf, or `null` for a field drawn otherwise. */
function leafControl(field: SchemaField, value: unknown, onChange: (value: unknown) => void): ReactNode {
  switch (field.type) {
    case 'boolean':
      return <input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
    case 'number': {
      const radians = field.unit === 'radians';
      return (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 'any'}
          value={typeof value === 'number' && radians ? degrees(value) : numberText(value)}
          // `valueAsNumber` is `NaN` for an empty input, which the setting
          // refuses with its reason rather than reading as zero.
          onChange={(event) => {
            const typed = event.target.valueAsNumber;
            onChange(radians ? (typed * Math.PI) / 180 : typed);
          }}
          className={INPUT}
        />
      );
    }
    case 'string':
      return (
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          className={INPUT}
        />
      );
    case 'color':
      return (
        <input
          type="color"
          value={typeof value === 'string' ? value : field.default}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'enum':
      return (
        <select value={typeof value === 'string' ? value : field.default} onChange={(event) => onChange(event.target.value)} className={INPUT}>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
    case 'vec2':
    case 'vec3': {
      const axes = axesOf(value, field.default);
      return (
        <div className="flex gap-1.5">
          {axes.map((axis, index) => (
            <input
              key={AXES[index]}
              type="number"
              min={field.min}
              max={field.max}
              step={field.step ?? 0.1}
              aria-label={`${field.label} ${AXES[index] ?? index}`}
              value={field.type === 'vec3' && field.unit === 'radians' ? degrees(axis) : axis}
              onChange={(event) => {
                const typed = event.target.valueAsNumber;
                const radians = field.type === 'vec3' && field.unit === 'radians';
                onChange(axes.map((other, at) => (at === index ? (radians ? (typed * Math.PI) / 180 : typed) : other)));
              }}
              className={INPUT}
            />
          ))}
        </div>
      );
    }
    case 'object':
    case 'union':
    case 'asset':
    case 'entity':
    case 'list':
    case 'custom':
      return null;
    default:
      return field satisfies never;
  }
}

/** An object's or a variant's rows, each shown while its condition on a field beside it holds. */
function fieldRows(
  fields: Readonly<Record<string, SchemaField>>,
  value: Readonly<Record<string, unknown>>,
  onChange: (value: Record<string, unknown>) => void,
): ReactNode {
  return Object.entries(fields)
    .filter(([, field]) => field.shown !== false)
    .filter(([, field]) => field.shownWhen === undefined || !(field.shownWhen.field in value) || conditionHolds(field.shownWhen, value[field.shownWhen.field]))
    .map(([key, field]) => (
      <DerivedRow key={key} field={field} value={value[key]} problem={null} onChange={(next) => onChange({ ...value, [key]: next })} />
    ));
}

/**
 * A field's row: its label and hint, its control, and its problem under it.
 * An object's fields under its label; a union's selector and its variant's
 * rows. Nothing for a field only a drawer draws.
 */
export function DerivedRow({
  field,
  hint,
  value,
  problem,
  onChange,
}: {
  field: SchemaField;
  hint?: string | undefined;
  value: unknown;
  problem: string | null;
  onChange: (value: unknown) => void;
}): ReactNode {
  const said = problem === null ? null : <p className="mt-1 text-2xs text-error">{problem}</p>;
  const facts = hint === undefined ? { label: field.label } : { label: field.label, hint };
  if (field.type === 'object') {
    return (
      <Field {...facts} group>
        {fieldRows(field.fields, isRecord(value) ? value : {}, onChange)}
        {said}
      </Field>
    );
  }
  if (field.type === 'union') {
    const record = isRecord(value) ? value : {};
    const kind = typeof record['kind'] === 'string' && Object.hasOwn(field.variants, record['kind']) ? record['kind'] : field.default;
    const variant = field.variants[kind];
    return (
      <Field {...facts} group>
        <select value={kind} onChange={(event) => onChange(variantDefaults(field, event.target.value))} className={INPUT}>
          {Object.entries(field.variants).map(([name, option]) => (
            <option key={name} value={name}>
              {option.label}
            </option>
          ))}
        </select>
        {variant !== undefined && fieldRows(variant.fields, record, (next) => onChange({ ...next, kind }))}
        {said}
      </Field>
    );
  }
  const control = leafControl(field, value, onChange);
  if (control === null) return null;
  return (
    <Field {...facts}>
      {control}
      {said}
    </Field>
  );
}
