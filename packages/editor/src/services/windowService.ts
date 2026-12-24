import type { ReadonlyStore } from './store';

/**
 * A service a module gives the window, beside the kernel's own: what it does is
 * between it and its module, and this is all the window reads of it.
 *
 * In a file that imports no `EditorServices`, which lists them.
 */
export interface WindowService {
  /**
   * Its state, followed wherever the window asks modules' code for an answer:
   * an open menu, a command's button, a Hierarchy row.
   */
  readonly store?: ReadonlyStore<unknown>;
}
