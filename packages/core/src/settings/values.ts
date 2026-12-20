import { isRecord } from '../conform';
import { invalid, type DecodePath, type Decoded, type Diagnostic } from '../decoded';
import { isSettingId, type SettingId } from '../ids';
import type { Registry } from '../Registry';
import type { Setting, SettingScope } from './setting';

/**
 * A file's settings as stored: the values that differ from their default, by
 * id. Overrides rather than every value, so that a setting added later changes
 * no format, and a value nobody chose follows its default when the default
 * moves.
 */
export type SettingsJson = Readonly<Record<string, unknown>>;

/** The values read for one scope, each asked for by its setting. */
export interface SettingsValues {
  /** The value read for this setting, else its default. */
  get<T>(setting: Setting<T>): T;
  /** These values with this one, decoded by the setting; or why it will not do. */
  set<T>(setting: Setting<T>, value: unknown): Decoded<SettingsValues>;
}

/** A value, beside the setting that decoded it: the one handle it is given back to. */
interface Held<T> {
  readonly setting: Setting<T>;
  readonly value: T;
}

/**
 * Whether `held` was decoded by `setting`. The same id with another definition
 * — a test's registries beside the window's — is another setting, whose value
 * may be of another type.
 */
function isHeldBy<T>(held: Held<unknown>, setting: Setting<T>): held is Held<T> {
  return held.setting === setting;
}

function valuesOf(held: ReadonlyMap<SettingId, Held<unknown>>): SettingsValues {
  return {
    get: (setting) => {
      const entry = held.get(setting.id);
      return entry !== undefined && isHeldBy(entry, setting) ? entry.value : setting.default;
    },
    set: (setting, value) => {
      const decoded = setting.decode(value, [setting.id]);
      if (!decoded.ok) return decoded;
      const next = new Map(held);
      next.set(setting.id, { setting, value: decoded.value });
      return { ok: true, value: valuesOf(next) };
    },
  };
}

/** Every setting at its default. */
export function noOverrides(): SettingsValues {
  return valuesOf(new Map());
}

/**
 * The overrides of `scope`'s settings in `json`, each decoded by its setting.
 * Every other key is not read — an id no part of this build registers, one of
 * the other scope — and stays in the JSON as found, for `withSetting` to keep.
 * What is refused is its caller's to act on: a project value refuses the
 * project, an application value is not read and is said once.
 */
export function readSettings(
  // The registry alone, not `CoreRegistries`: what that names reaches back here.
  registries: { readonly settings: Registry<SettingId, Setting<unknown>> },
  scope: SettingScope,
  json: unknown,
  path: DecodePath,
): { readonly values: SettingsValues; readonly refused: readonly Diagnostic[] } {
  if (!isRecord(json)) return { values: noOverrides(), refused: [invalid(path, 'an object', json)] };
  const held = new Map<SettingId, Held<unknown>>();
  const refused: Diagnostic[] = [];
  for (const [key, value] of Object.entries(json)) {
    const setting = isSettingId(key) ? registries.settings.get(key) : undefined;
    if (setting?.scope !== scope) continue;
    const decoded = setting.decode(value, [...path, key]);
    if (decoded.ok) held.set(setting.id, { setting, value: decoded.value });
    else refused.push(...decoded.diagnostics);
  }
  return { values: valuesOf(held), refused };
}

/**
 * `json` with this setting's value: without its key when the value is the
 * default, compared as JSON, so a file holds only what someone chose. Every
 * other key is kept as found, in its place.
 */
export function withSetting<T>(json: SettingsJson, setting: Setting<T>, value: T): SettingsJson {
  if (JSON.stringify(value) !== JSON.stringify(setting.default)) return { ...json, [setting.id]: value };
  return Object.fromEntries(Object.entries(json).filter(([key]) => key !== setting.id));
}
