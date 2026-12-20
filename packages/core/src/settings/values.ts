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

/** A value `JSON.stringify` writes back as it was read: what a file of settings may hold. */
function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

/**
 * A file's or a message's settings, checked to be an object of JSON values and
 * no more: what each value is, is its setting's to say, read where the
 * registries are (`readSettings`). Each key that holds no JSON is named.
 */
export function decodeSettingsJson(value: unknown, path: DecodePath): Decoded<SettingsJson> {
  if (!isRecord(value)) return { ok: false, diagnostics: [invalid(path, 'an object of settings', value)] };
  const refused = Object.entries(value)
    .filter(([, item]) => !isJsonValue(item))
    .map(([key, item]) => invalid([...path, key], 'a JSON value', item));
  return refused.length === 0 ? { ok: true, value } : { ok: false, diagnostics: refused };
}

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
 * A project's settings as every reader of a project takes them: each of its
 * registered project settings decoded, and a value refused refusing the
 * project — what a build, Play and a device run must all read the same way.
 * `json` is `project.json`'s `settings`, or what a manifest or a launch carries.
 */
export function decodeProjectSettings(
  registries: { readonly settings: Registry<SettingId, Setting<unknown>> },
  json: SettingsJson,
): Decoded<SettingsValues> {
  const { values, refused } = readSettings(registries, 'project', json, ['settings']);
  return refused.length === 0 ? { ok: true, value: values } : { ok: false, diagnostics: refused };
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

/**
 * `json` with each setting `change` names written by `withSetting`, every
 * other key kept as found: what a Save sends, applied to the file it lands in.
 * Each id must be one of `scope`'s registered settings and each value one its
 * setting takes, else nothing is written and each fault is named — a window
 * of this build sends nothing else, so a refusal is a defect or a script's.
 */
export function writeSettings(
  registries: { readonly settings: Registry<SettingId, Setting<unknown>> },
  scope: SettingScope,
  json: SettingsJson,
  change: SettingsJson,
): Decoded<SettingsJson> {
  let written = json;
  const refused: Diagnostic[] = [];
  for (const [key, value] of Object.entries(change)) {
    const setting = isSettingId(key) ? registries.settings.get(key) : undefined;
    if (setting?.scope !== scope) {
      refused.push({ code: 'field.unexpected', message: `is no ${scope} setting this build registers`, path: [key] });
      continue;
    }
    const decoded = setting.decode(value, [key]);
    if (decoded.ok) written = withSetting(written, setting, decoded.value);
    else refused.push(...decoded.diagnostics);
  }
  return refused.length === 0 ? { ok: true, value: written } : { ok: false, diagnostics: refused };
}
