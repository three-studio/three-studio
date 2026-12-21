import type { ConsoleService, Contribution } from './console';

/**
 * Calls a contribution's code: its answer, or `fallback` when it throws, which
 * is said once (`ConsoleService.fault`).
 *
 * The kernel calls a module's code from the places a person relies on — a
 * menu's build, a bar's render, a key — and a throw there used to take the
 * place down with it: a command whose verdict threw blanked the whole toolbar
 * its button sat in. Contained where the kernel calls it, a contribution that
 * throws costs its own row or button, this time, and nothing else.
 *
 * A closure per call: for gestures, menu builds and a command's answers. Code
 * that runs per frame or per row writes its `try` in place, so the path that
 * does not throw allocates nothing.
 */
export function contained<T>(console: ConsoleService, contribution: Contribution, call: () => T, fallback: T): T {
  try {
    return call();
  } catch (error) {
    console.fault(contribution, error);
    return fallback;
  }
}
