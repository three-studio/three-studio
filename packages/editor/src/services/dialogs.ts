import type { ConfirmOptions, TextPromptOptions } from '@three-studio/ui';
import { createStore } from 'zustand';
import type { ReadonlyStore } from './store';

interface PendingPrompt extends TextPromptOptions {
  readonly resolve: (value: string | null) => void;
}

/** How a confirmation was answered: its button, the alternative's, or neither. */
type ConfirmAnswer = 'accept' | 'alternative' | 'cancel';

interface PendingConfirm extends ConfirmOptions {
  readonly resolve: (answer: ConfirmAnswer) => void;
}

/** The one text prompt and the one confirmation a window may be asking, which `PromptHost` draws. */
export interface DialogsState {
  readonly prompt: PendingPrompt | null;
  readonly confirm: PendingConfirm | null;
}

/** What to do with unsaved work before it would be lost. */
export type SaveAnswer = 'save' | 'discard' | 'cancel';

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
  /**
   * Asks what becomes of unsaved work: Save, Don't Save or Cancel. Dismissing
   * without choosing is a Cancel, as is a second question asked over this one.
   */
  askToSave(options: Pick<ConfirmOptions, 'title' | 'message'>): Promise<SaveAnswer>;
  submit(value: string): void;
  accept(): void;
  /** The confirmation's alternative: Don't Save. */
  alternate(): void;
  cancel(): void;
}

const SAVE_ANSWERS: Readonly<Record<ConfirmAnswer, SaveAnswer>> = {
  accept: 'save',
  alternative: 'discard',
  cancel: 'cancel',
};

export function createDialogsService(): DialogsService {
  const store = createStore<DialogsState>()(() => ({ prompt: null, confirm: null }));
  const { getState: get, setState: set } = store;
  /** Puts a confirmation up, answering the one it replaces as cancelled. */
  const confirm = (options: ConfirmOptions): Promise<ConfirmAnswer> => {
    get().confirm?.resolve('cancel');
    return new Promise((resolve) => set({ confirm: { ...options, resolve } }));
  };
  const answer = (given: ConfirmAnswer): void => {
    get().confirm?.resolve(given);
    set({ confirm: null });
  };
  return {
    store,
    // A second request replaces the first rather than stacking dialogs: the
    // first is answered as if cancelled.
    askForText: (options) => {
      get().prompt?.resolve(null);
      return new Promise((resolve) => set({ prompt: { ...options, resolve } }));
    },
    askToConfirm: async (options) => (await confirm(options)) === 'accept',
    askToSave: async (options) =>
      SAVE_ANSWERS[
        await confirm({ ...options, confirmLabel: 'Save', alternative: { label: "Don't Save" } })
      ],
    submit: (value) => {
      get().prompt?.resolve(value);
      set({ prompt: null });
    },
    accept: () => answer('accept'),
    alternate: () => answer('alternative'),
    cancel: () => {
      get().prompt?.resolve(null);
      set({ prompt: null });
      answer('cancel');
    },
  };
}
