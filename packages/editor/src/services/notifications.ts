import type { Toast, ToastInput } from '@three-studio/ui';
import { createStore } from 'zustand';
import type { ReadonlyStore } from './store';

/**
 * The window's transient messages.
 *
 * Rules taken from the libraries that have thought about this hardest (Sonner,
 * Carbon, Polaris, Fluent):
 *
 *   - a toast is never the only way to reach something. Its actions are
 *     shortcuts, and the same thing must be reachable from a menu or a panel;
 *   - information and success dismiss themselves; warnings and errors do not.
 *     Something went wrong is not a message to time out from under someone;
 *   - a running task holds its toast until it finishes, then becomes the
 *     result rather than adding a second one;
 *   - the stack is capped. Twenty toasts is a log, and we have a Console.
 */
export interface NotificationsState {
  readonly toasts: readonly Toast[];
}

/**
 * One toast at a time for one subject. `show` replaces the slot's toast where
 * it stands, or pushes a new one when the person has dismissed it; it never
 * stacks a second.
 *
 * For a message that can be said again before it has been read: a failed Play
 * pressed again, a gesture refused at each try. Stacked, the copies say nothing
 * more than one, and they push everything else off the five.
 *
 * Whether the toast is up is read from the store, never remembered: a toast the
 * person closed, or that Clear all or the cap took, is gone, and updating it
 * would say nothing to anyone. A replacement goes through `update`, which keeps
 * the fields the new toast leaves out — so callers give the whole toast.
 */
export interface ToastSlot {
  show(toast: ToastInput): void;
  dismiss(): void;
}

export interface NotificationsService {
  readonly store: ReadonlyStore<NotificationsState>;
  /** Adds a toast and returns its id, so a running task can update it. */
  push(toast: ToastInput): string;
  /** Replaces the fields given; used to drive progress and then the result. */
  update(id: string, toast: Partial<ToastInput>): void;
  dismiss(id: string): void;
  clear(): void;
  slot(): ToastSlot;
}

/** Older ones fall off the bottom; the newest is always the one you can read. */
const MAX_VISIBLE = 5;

export function createNotificationsService(): NotificationsService {
  const store = createStore<NotificationsState>()(() => ({ toasts: [] }));
  const { getState: get, setState: set } = store;

  const push = (toast: ToastInput): string => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set({ toasts: [...get().toasts, { ...toast, id, createdAt: Date.now() }].slice(-MAX_VISIBLE) });
    return id;
  };
  const update = (id: string, toast: Partial<ToastInput>): void =>
    set({
      toasts: get().toasts.map((existing) =>
        existing.id === id
          ? // `createdAt` is refreshed so a toast that becomes a result starts
            // its dismissal countdown then, not when the task began.
            { ...existing, ...toast, createdAt: Date.now() }
          : existing,
      ),
    });
  const dismiss = (id: string): void => set({ toasts: get().toasts.filter((toast) => toast.id !== id) });

  return {
    store,
    push,
    update,
    dismiss,
    clear: () => set({ toasts: [] }),
    slot: () => {
      let id: string | null = null;
      return {
        show(toast) {
          if (id !== null && get().toasts.some((shown) => shown.id === id)) update(id, toast);
          else id = push(toast);
        },
        dismiss() {
          if (id !== null) dismiss(id);
          id = null;
        },
      };
    },
  };
}
