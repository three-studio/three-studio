import type { Diagnostic, Setting, SettingScope, SettingsValues } from '@three-studio/core';

/** A value a row put, beside why its setting refuses it, or `null`. */
interface Put {
  readonly value: unknown;
  readonly problem: string | null;
}

/**
 * What the settings view holds between opening and Save: the settings as the
 * window held them, and every value a row put since.
 *
 * A refused value is kept and shown where it was typed, with its reason, and
 * Save waits for it to be fixed: a row that snapped back to its old value would
 * look like a field that ignored the keystroke. Only what was put is saved, so
 * a change another window made meanwhile — a module's dialog writing its
 * settings — is not undone by a copy taken when the view opened.
 */
export interface SettingsDraft {
  /** What a derived row shows: the value last put, refused or not, else the one held. */
  shown(setting: Setting<unknown>): unknown;
  /** The value held or last accepted, by its handle: what a drawer is given. */
  value<T>(setting: Setting<T>): T;
  /** Why the value last put will not do, or `null`. */
  problem(setting: Setting<unknown>): string | null;
  /** This draft with one more value, decoded by its setting. */
  put(setting: Setting<unknown>, value: unknown): SettingsDraft;
  /** The first problem among the values put, after its row's label: Save waits while there is one. */
  readonly blocked: string | null;
  /** Each setting put and its value: what Save sends. */
  change(): ReadonlyMap<Setting<unknown>, unknown>;
}

/** A refusal as a row says it: where in the value, then why, for a list's item or an object's field. */
function problemOf(diagnostics: readonly Diagnostic[]): string {
  const [first] = diagnostics;
  if (first === undefined) return 'is refused';
  // The first step is the setting's own id, which the row already names.
  const within = first.path
    .slice(1)
    .map((step) => (typeof step === 'number' ? `[${step}]` : `.${step}`))
    .join('')
    .replace(/^\./, '');
  return within === '' ? first.message : `${within}: ${first.message}`;
}

function blockedBy(puts: ReadonlyMap<Setting<unknown>, Put>): string | null {
  for (const [setting, { problem }] of puts) if (problem !== null) return `${setting.field.label}: ${problem}`;
  return null;
}

/** A draft of `held`, with nothing put yet. */
export function draftOf(held: Readonly<Record<SettingScope, SettingsValues>>): SettingsDraft {
  return draftWith(held, new Map());
}

function draftWith(
  values: Readonly<Record<SettingScope, SettingsValues>>,
  puts: ReadonlyMap<Setting<unknown>, Put>,
): SettingsDraft {
  return {
    shown: (setting) => {
      const put = puts.get(setting);
      return put === undefined ? values[setting.scope].get(setting) : put.value;
    },
    value: (setting) => values[setting.scope].get(setting),
    problem: (setting) => puts.get(setting)?.problem ?? null,
    put(setting, value) {
      const decoded = values[setting.scope].set(setting, value);
      const next = new Map(puts);
      if (!decoded.ok) {
        next.set(setting, { value, problem: problemOf(decoded.diagnostics) });
        return draftWith(values, next);
      }
      next.set(setting, { value, problem: null });
      return draftWith({ ...values, [setting.scope]: decoded.value }, next);
    },
    blocked: blockedBy(puts),
    change: () => new Map([...puts.keys()].map((setting): [Setting<unknown>, unknown] => [setting, values[setting.scope].get(setting)])),
  };
}
