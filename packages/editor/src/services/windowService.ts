import type { AssetKind } from '@three-studio/core';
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
  /**
   * Called once the window is mounted; what it answers is called when the
   * window goes. For what listens to the window itself — a pointer held down, a
   * drag —, which a service cannot do as it is made, before there is one. What
   * follows a store alone subscribes as the service is made.
   */
  start?(): () => void;
  /**
   * What the game about to start is handed of its module's, or why there must be
   * none: asked at each press of Play, of every service at once, and waited for
   * before there is a world.
   */
  beforePlay?(): Promise<PlayAnswer>;
}

export type PlayAnswer =
  /** What the kind's one file gives a game: what its loader answers where a build's is loaded (`BundleLoaderDefinition`). */
  | { readonly ok: true; readonly kind: AssetKind; readonly bundle: unknown }
  /** No game starts, and a toast says these. The details are the service's to write in the Console, which the toast offers. */
  | { readonly ok: false; readonly title: string; readonly description: string };
