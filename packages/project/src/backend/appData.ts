import type { Decoder, Diagnostic } from '@three-studio/core';

/*
 * Three Studio's own files, as a feature reads and writes them: the app keeps
 * them in its data directory, and its main process makes the one `AppData`.
 */

/** One of the files, as the main process keeps it: `{ "version": n, …content }`. */
export interface AppDataFile<T extends object> {
  /** Its name in the data directory, and what a notice names. */
  readonly name: string;
  readonly version: number;
  /** Its content, its version taken out. */
  readonly decode: Decoder<T>;
  /** What stands when it is missing or not read. */
  empty(): T;
  /**
   * What a file not read still gives, written back at once at this version;
   * `null` when it gives nothing. Only for what a phone remembers — the
   * devices' token —, which a format moving must not take from it.
   */
  kept?(found: Readonly<Record<string, unknown>>): T | null;
}

export interface AppData {
  /** The folder they are in, for a file that keeps a rule of its own beside them: the devices' certificate. */
  readonly folder: string;
  /** Missing: its empty value. Of another version, or a content its decoder refuses: its empty value, said once a run. */
  read<T extends object>(file: AppDataFile<T>): Promise<T>;
  /** Written whole, atomically, stamped with its version. */
  write<T extends object>(file: AppDataFile<T>, value: T): Promise<void>;
  /** Faults a reader found inside a file it read — a setting refused —, said once a run with the file's others. */
  refuse(file: AppDataFile<object>, diagnostics: readonly Diagnostic[]): void;
}
