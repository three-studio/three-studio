import { contributedName, type HostHandle } from '@three-studio/host-api';
import type { AskingWindow, BackendHost, BackendRegistries } from '@three-studio/project';
import type { CallEvent } from './ipc';
import type { Windows } from './windows';

/*
 * The app's side of what features contribute: the host their handlers work
 * with, and their channels registered. No Electron here, so a test makes both.
 */

/** What the main's root gives the host: everything it answers but the events, which go out by their wire name. */
export interface BackendHostDeps extends Omit<BackendHost, 'tell' | 'onProjectLeft'> {
  /** Sends every editor window a message. */
  readonly send: (name: string, value: unknown) => void;
}

/** The process's one host, and what tells it that the project's last window has closed. */
export function createBackendHost({ send, ...given }: BackendHostDeps): { host: BackendHost; projectLeft: () => void } {
  const leaving = new Set<() => void>();
  return {
    host: {
      ...given,
      tell: (event, value) => send(contributedName(event.name), value),
      onProjectLeft(listener) {
        leaving.add(listener);
        return () => void leaving.delete(listener);
      },
    },
    projectLeft: () => {
      for (const listener of leaving) listener();
    },
  };
}

type Dialogs = Pick<Windows, 'ask' | 'pickSavePath'>;

/** The window a call came from, by its id: its dialogs are the window table's, the smoke harness's answers with them. */
function askingWindow(windows: Dialogs, from: number): AskingWindow {
  return {
    // Cancel first, the default and what Escape answers: `action` is what
    // cannot be taken back.
    confirm: async ({ message, detail, action }) =>
      (await windows.ask(from, { type: 'warning', buttons: ['Cancel', action], defaultId: 0, cancelId: 0, message, detail })) === 1,
    savePath: ({ title, defaultPath, filter }) =>
      windows.pickSavePath(from, {
        title,
        defaultPath,
        filters: [filter],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      }),
  };
}

/**
 * Registers every contributed channel, each under its prefixed name, through
 * what the kernel's go through: a window reaches one by its id, behind the
 * prefix its preload adds, and an id nobody registered has no handler at all.
 */
export function serveContributed(
  registries: BackendRegistries,
  host: BackendHost,
  windows: Dialogs,
  register: (name: string, handle: HostHandle<CallEvent>) => void,
): void {
  for (const { id, handle } of registries.channels.values()) {
    register(contributedName(id), (event, values) => handle({ host, window: askingWindow(windows, event.sender.id) }, values));
  }
}
