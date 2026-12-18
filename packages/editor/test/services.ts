import { createStudioBridge, type HostTransport, type StudioBridge, type WindowIdentity } from '@three-studio/host-api';
import { createOverlayStack } from '@three-studio/ui';
import type { EditorRegistries } from '../src/registries';
import { createEditorServices } from '../src/services/createEditorServices';
import type { EditorServices } from '../src/services/services';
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
 * `answers`, and rejecting one it has no answer for, naming it.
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
      return name in answers ? Promise.resolve(answers[name]) : Promise.reject(new Error(`${name}: no answer in this test`));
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
