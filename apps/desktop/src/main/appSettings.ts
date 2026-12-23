import {
  decodeAppSettingsFile,
  isSettingId,
  readSettings,
  unwrap,
  writeSettings,
  type CoreRegistries,
  type SettingId,
  type SettingsJson,
  type SettingsValues,
} from '@three-studio/core';
import type { AppData, AppDataFile } from '@three-studio/project';

/*
 * Three Studio's own settings, in `settings.json`: this person's, on this
 * computer, for every project — the editor's snap steps and cache budget, the
 * device server's, the key bindings.
 *
 * Held by the main process, which reads the file once, at the first need, and
 * writes it at each change: windows ask it, and are told when another changed
 * it, so two windows never hold two versions of one person's settings. A hand
 * edit made while Three Studio runs is not seen, and the next change writes
 * over it.
 */

export const APP_SETTINGS_FILE: AppDataFile<{ settings: SettingsJson }> = {
  name: 'settings.json',
  version: 1,
  decode: decodeAppSettingsFile,
  empty: () => ({ settings: {} }),
};

export interface AppSettings {
  /** The settings as held, each read by its handle. */
  values(): Promise<SettingsValues>;
  /** The file's settings as held: what a window reads with its own registries. */
  json(): Promise<SettingsJson>;
  /**
   * Writes these settings: each id an application setting's and each value
   * one it takes, else nothing is written and the call is refused, naming
   * them. The file is written, the listeners awaited, every window told; the
   * file's other keys stay as found. A listener that throws — a certificate
   * HTTPS could not be made for — rejects the call once every window has
   * been told what the file now holds.
   */
  set(change: SettingsJson): Promise<SettingsJson>;
  /** Hears the ids of each change, awaited by `set`. Answers how to stop. */
  onChange(listener: (ids: ReadonlySet<SettingId>) => Promise<void>): () => void;
}

interface Held {
  readonly json: SettingsJson;
  readonly values: SettingsValues;
}

export function createAppSettings(
  appData: AppData,
  registries: Pick<CoreRegistries, 'settings'>,
  /** How every window hears the settings changed: the main's root sends them. */
  tell: (json: SettingsJson) => void,
): AppSettings {
  const listeners = new Set<(ids: ReadonlySet<SettingId>) => Promise<void>>();
  let held: Promise<Held> | null = null;
  // Writes in the order the changes were made: two atomic writes in flight
  // could otherwise land the older one last.
  let writing: Promise<void> = Promise.resolve();

  const load = async (): Promise<Held> => {
    const { settings } = await appData.read(APP_SETTINGS_FILE);
    const { values, refused } = readSettings(registries, 'application', settings, ['settings']);
    // Not read, its default standing; kept in the file as found until the
    // person sets it, as a project keeps a value it cannot judge.
    if (refused.length > 0) appData.refuse(APP_SETTINGS_FILE, refused);
    return { json: settings, values };
  };
  const current = (): Promise<Held> => (held ??= load());

  return {
    values: async () => (await current()).values,
    json: async () => (await current()).json,
    async set(change) {
      const before = await current();
      const json = unwrap(writeSettings(registries, 'application', before.json, change), 'Three Studio settings');
      const { values } = readSettings(registries, 'application', json, ['settings']);
      // Held before the write is awaited: a second change made meanwhile is
      // laid over this one, not over what the file held before it.
      held = Promise.resolve({ json, values });
      const written = writing.then(() => appData.write(APP_SETTINGS_FILE, { settings: json }));
      writing = written.catch(() => undefined);
      await written;
      const ids = new Set(Object.keys(change).filter(isSettingId));
      try {
        for (const listener of listeners) await listener(ids);
      } finally {
        tell(json);
      }
      return json;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
