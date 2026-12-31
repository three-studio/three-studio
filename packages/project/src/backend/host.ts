import type { CoreRegistries, SettingId, SettingsValues } from '@three-studio/core';
import type { ContributedEvent } from '@three-studio/host-api';
import type { Project } from '../project';
import type { AppData } from './appData';

/** What a handler is given of the call it answers. */
export interface BackendCall {
  readonly host: BackendHost;
  /** The window that asked. */
  readonly window: AskingWindow;
}

/**
 * What the app's process offers its features. One per process, made by the
 * main's root, and what a service of the process is keyed by: a feature that
 * keeps something between two calls — the device server — keeps it in a
 * `WeakMap` on the host, made at its first use, and exports the accessor. One
 * feature reaches another through that accessor, never through a member here.
 *
 * Apart from `ProjectHost`, which is what a project needs wherever it runs, a
 * command line included: this one is the app's — its windows, its data, its
 * settings.
 */
export interface BackendHost {
  /** What the process decodes documents, settings and assets through. */
  readonly registries: CoreRegistries;
  /** Where the prebuilt player is looked for, in order. */
  readonly playerRoots: readonly string[];
  /** The open project; refused when there is none. */
  project(): Project;
  /** Three Studio's own files, and their folder. */
  readonly appData: AppData;
  /** Three Studio's settings, as this process holds them. */
  readonly settings: {
    values(): Promise<SettingsValues>;
    /** Hears the ids of each change, awaited by whoever made it. Answers how to stop. */
    onChange(listener: (ids: ReadonlySet<SettingId>) => Promise<void>): () => void;
  };
  /** Tells every editor window. Ordered against no reply: an event whose order matters carries a number. */
  tell<T>(event: ContributedEvent<T>, value: T): void;
  /** Hears the project's last window close: what a service holds of the project goes then. Answers how to stop. */
  onProjectLeft(listener: () => void): () => void;
  showInFileManager(path: string): void;
  /** A line for whoever runs the app from its sources. */
  trace(line: string): void;
}

/** The window a call came from: what only a person at it can answer, and what it alone is told. */
export interface AskingWindow {
  /** A native warning over it: whether the person chose `action`. Asked by the main process, so no script answers it. */
  confirm(question: { readonly message: string; readonly detail: string; readonly action: string }): Promise<boolean>;
  /** Its Save dialog, opened on that path: the path chosen, or `null` when it was cancelled. */
  savePath(options: {
    readonly title: string;
    readonly defaultPath: string;
    readonly filter: { readonly name: string; readonly extensions: string[] };
  }): Promise<string | null>;
  /** Its folder picker, opened on that folder, `action` its button: the folder picked, or `null` when it was dismissed. */
  pickFolder(options: { readonly title: string; readonly defaultPath: string | null; readonly action: string }): Promise<string | null>;
  /** To that window alone; nothing once it is gone, which a call that takes long outlives. */
  tell<T>(event: ContributedEvent<T>, value: T): void;
}
