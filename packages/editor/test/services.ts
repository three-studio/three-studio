import { createStudioBridge, type HostTransport, type StudioBridge, type WindowIdentity } from '@three-studio/host-api';
import { createOverlayStack } from '@three-studio/ui';
import { onTestFinished, vi } from 'vitest';
import type { StoreApi } from 'zustand';
import type { EditorRegistries } from '../src/registries';
import { createEditorServices } from '../src/services/createEditorServices';
import type { ConsoleService } from '../src/services/console';
import type { EditorServices } from '../src/services/services';
import type { ReadonlyStore } from '../src/services/store';
import { builtInRegistries } from './registries';

/** The host a test window talks to, and what the window said to it. */
export interface TestHost {
  /** The client, built as the preload builds it: every reply decoded before the window hears it. */
  readonly bridge: StudioBridge;
  /** Every message the window sent, by its wire name, in order. */
  readonly sent: readonly (readonly [name: string, value: unknown])[];
  /** Every call the window made, by its wire name, with its arguments, in order. */
  readonly invoked: readonly (readonly [name: string, args: readonly unknown[]])[];
  /** Fires a host event at the window's listeners, as the host would; decoded first, as there. */
  fire(name: string, value: unknown): void;
}

const IDENTITY: WindowIdentity = {
  platform: 'darwin',
  windowRole: 'editor',
  projectPath: null,
  sceneId: null,
  versions: { electron: 'test', chrome: 'test', node: 'test' },
  smoke: false,
};

/**
 * A host answering each call by its channel's wire name (`project:open`) from
 * `answers`, and rejecting one it has no answer for, naming it. An answer that
 * is a function is called with the call's arguments, for a reply that depends
 * on them or changes from one call to the next; one that throws rejects.
 *
 * Over the real client rather than a stub of `StudioBridge`, so that an answer
 * of the wrong shape is refused where a real reply would be.
 */
export function testHost(answers: Readonly<Record<string, unknown>> = {}, identity: Partial<WindowIdentity> = {}): TestHost {
  const sent: [string, unknown][] = [];
  const invoked: [string, readonly unknown[]][] = [];
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const transport: HostTransport = {
    invoke: (name, args) => {
      invoked.push([name, args]);
      if (!(name in answers)) return Promise.reject(new Error(`${name}: no answer in this test`));
      const answer = answers[name];
      return Promise.resolve().then(() => (typeof answer === 'function' ? answer(...args) : answer));
    },
    send: (name, value) => void sent.push([name, value]),
    on: (name, listener) => {
      const heard = listeners.get(name) ?? new Set();
      heard.add(listener);
      listeners.set(name, heard);
      return () => heard.delete(listener);
    },
    pathForFile: (file) => `/dropped/${file.name}`,
  };
  return {
    bridge: createStudioBridge(transport, { ...IDENTITY, ...identity }),
    sent,
    invoked,
    fire: (name, value) => listeners.get(name)?.forEach((listener) => listener(value)),
  };
}

/**
 * A window's services as its root makes them: the built-in registries unless a
 * test hands its own, a host that answers nothing unless it hands one, and a
 * stack of its own. Each test makes its own, so nothing is reset between two.
 */
export function testServices(
  options: { readonly registries?: EditorRegistries; readonly host?: StudioBridge } = {},
): EditorServices {
  return createEditorServices(
    options.registries ?? builtInRegistries(),
    options.host ?? testHost().bridge,
    createOverlayStack(),
  );
}

/** Whether a service's store is the zustand store it was made as, which every service's is. */
function isWritable<S>(store: ReadonlyStore<S>): store is StoreApi<S> {
  return 'setState' in store && typeof store.setState === 'function';
}

/**
 * Writes a service's state for a test to start from, where reaching it through
 * the service's own methods would mean answering every host call they make.
 *
 * Tests only: a window's code changes a service's state through its methods,
 * which is what keeps a change to one place to be looked for.
 */
export function seed<S>(store: ReadonlyStore<S>, state: Partial<S>): void {
  if (!isWritable(store)) throw new Error('a service store that cannot be written');
  store.setState(state);
}

/**
 * The Console's lines from here to the end of the test, captured as the
 * window's root captures them: what a contribution's fault says. Devtools'
 * own `console.error` is muted meanwhile.
 */
export function captureConsole(console: ConsoleService): () => string[] {
  const muted = vi.spyOn(globalThis.console, 'error').mockImplementation(() => {});
  // `capture` listens on the window for uncaught errors; Node has none.
  if (typeof window === 'undefined') vi.stubGlobal('window', new EventTarget());
  const release = console.capture();
  onTestFinished(() => {
    release();
    muted.mockRestore();
    vi.unstubAllGlobals();
  });
  return () => console.store.getState().entries.map(({ text }) => text);
}
