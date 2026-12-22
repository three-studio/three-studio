import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  decodeJson,
  formatDiagnostics,
  isRecord,
  versionRefusal,
  type Decoded,
  type Diagnostic,
} from '@three-studio/core';
import type { AppDataNotice } from '@three-studio/host-api';
import { atomicWrite, type AppData, type AppDataFile } from '@three-studio/project';

/*
 * Three Studio's own files, in the app's data directory: the layouts, the
 * recent projects, the build output folders, the settings.
 *
 * Each used to be read its own way — a cast, a version compared or not, a bare
 * array still taken years on — and each failure was swallowed in silence, so a
 * person whose layouts vanished after an update had nothing to go on. They are
 * read here alike: decoded by their file's decoder, past the version this
 * build stamps, and a file not read is said, once a run, while the defaults
 * stand. No file is converted (until the 1.0.0, a format moves by moving its
 * version): the next write starts it over at this one.
 */

/** The text a file holds, or `null` when there is none: a first run, not a fault. */
async function textOf(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return null;
    throw cause;
  }
}

function contentOf<T extends object>(file: AppDataFile<T>, json: unknown): Decoded<T> {
  if (!isRecord(json)) return file.decode(json, []);
  const { version, ...content } = json;
  return version === file.version ? file.decode(content, []) : versionRefusal(version, file.version);
}

export function createAppData(
  directory: string,
  /** How a notice reaches the windows: the main's root sends it to every one. */
  say: (notice: AppDataNotice) => void,
): AppData {
  // The object's, not the module's: a test makes its own, and says its own.
  const told = new Set<string>();
  const refuse = (file: AppDataFile<object>, diagnostics: readonly Diagnostic[]): void => {
    if (told.has(file.name)) return;
    told.add(file.name);
    say({ file: file.name, message: formatDiagnostics(join(directory, file.name), diagnostics) });
  };
  const write = <T extends object>(file: AppDataFile<T>, value: T): Promise<void> =>
    atomicWrite(join(directory, file.name), JSON.stringify({ version: file.version, ...value }, null, 2));
  return {
    folder: directory,
    async read(file) {
      let text: string | null;
      try {
        text = await textOf(join(directory, file.name));
      } catch (cause) {
        refuse(file, [{ code: 'field.invalid', message: `could not be read (${String(cause)})`, path: [] }]);
        return file.empty();
      }
      if (text === null) return file.empty();
      const json = decodeJson(text);
      const content = json.ok ? contentOf(file, json.value) : json;
      if (content.ok) return content.value;
      refuse(file, content.diagnostics);
      const kept = json.ok && isRecord(json.value) ? (file.kept?.(json.value) ?? null) : null;
      if (kept === null) return file.empty();
      // Written now, so that the next run reads it and says nothing.
      await write(file, kept);
      return kept;
    },
    write,
    refuse,
  };
}
