import type { ConfirmOptions, TextPromptOptions } from '@three-studio/ui';
import { createStore } from 'zustand';
import type { ReadonlyStore } from './store';

interface PendingPrompt extends TextPromptOptions {
  readonly resolve: (value: string | null) => void;
}

interface PendingConfirm extends ConfirmOptions {
  readonly resolve: (confirmed: boolean) => void;
}

/** The one text prompt and the one confirmation a window may be asking, which `PromptHost` draws. */
export interface DialogsState {
  readonly prompt: PendingPrompt | null;
  readonly confirm: PendingConfirm | null;
}

export interface DialogsService {
  readonly store: ReadonlyStore<DialogsState>;
  /**
   * Asks the user for a line of text, resolving to `null` when cancelled.
   *
   * Electron does not implement `window.prompt` — it throws "prompt() is not
   * supported" — so the browser built-in is not an option, and using it
   * silently broke the buttons that did.
   */
  askForText(options: TextPromptOptions): Promise<string | null>;
  /**
   * Asks a yes-or-no question, for something that cannot be undone.
   *
   * Deleting an asset is one: the file leaves the project, and no amount of
   * Cmd+Z brings it back. Dismissing without choosing is a no.
   */
  askToConfirm(options: ConfirmOptions): Promise<boolean>;
  submit(value: string): void;
  accept(): void;
  cancel(): void;
}

export function createDialogsService(): DialogsService {
  const store = createStore<DialogsState>()(() => ({ prompt: null, confirm: null }));
  const { getState: get, setState: set } = store;
  return {
    store,
    // A second request replaces the first rather than stacking dialogs: the
    // first is answered as if cancelled.
    askForText: (options) => {
      get().prompt?.resolve(null);
      return new Promise((resolve) => set({ prompt: { ...options, resolve } }));
    },
    askToConfirm: (options) => {
      get().confirm?.resolve(false);
      return new Promise((resolve) => set({ confirm: { ...options, resolve } }));
    },
    submit: (value) => {
      get().prompt?.resolve(value);
      set({ prompt: null });
    },
    accept: () => {
      get().confirm?.resolve(true);
      set({ confirm: null });
    },
    cancel: () => {
      get().prompt?.resolve(null);
      get().confirm?.resolve(false);
      set({ prompt: null, confirm: null });
    },
  };
}
