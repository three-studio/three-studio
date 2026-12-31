import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDefined, type AssetDelta } from '@three-studio/core';
import {
  EVENTS,
  createStudioBridge,
  sendEvent,
  serveChannels,
  type HostHandle,
  type HostTransport,
  type StudioBridge,
  type WindowIdentity,
} from '@three-studio/host-api';
import type { BackendRegistries } from '@three-studio/project';
import { createAppData } from '../apps/desktop/src/main/appData';
import { createAppSettings } from '../apps/desktop/src/main/appSettings';
import { createBackendHost, serveContributed } from '../apps/desktop/src/main/backend';
import { createHandlers, type CallEvent } from '../apps/desktop/src/main/ipc';
import { createSession } from '../apps/desktop/src/main/session';
import type { Sender } from '../apps/desktop/src/main/windows';

/*
 * The main process and its windows in one Node process, for a test of what
 * crosses between them: the real client, the real handlers — the kernel's and
 * the contributed — and a real project, with Electron's two functions — carry a
 * call, carry an event — written out here.
 */

/** What crosses between two processes is a copy: nothing one holds is shared with the other. */
const crossed = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const IDENTITY: WindowIdentity = {
  platform: 'darwin',
  windowRole: 'editor',
  projectPath: null,
  sceneId: null,
  versions: { electron: 'test', chrome: 'test', node: 'test' },
  smoke: false,
};

/**
 * A new project, open in a main made over these registries, every delta it
 * told, and a bridge per window asked for. `folder` is what a person asked for
 * a folder picks: none, by default.
 */
export async function openStudio(registries: BackendRegistries, folder: string | null = null) {
  const editors: Sender[] = [];
  const told: AssetDelta[] = [];
  const session = createSession({
    registries,
    onAssetsChanged: (delta) => {
      told.push(delta);
      for (const editor of editors) sendEvent(editor, EVENTS.assetsChanged, delta);
    },
  });
  const userData = await mkdtemp(join(tmpdir(), 'studio-windows-data-'));
  const appData = createAppData(userData, () => undefined);
  const appSettings = createAppSettings(appData, registries, () => undefined);
  const { path } = await session.create('Two Windows', await mkdtemp(join(tmpdir(), 'studio-windows-')));

  const served = new Map<string, HostHandle<CallEvent>>();
  const register = (name: string, handle: HostHandle<CallEvent>) => void served.set(name, handle);
  serveChannels(
    createHandlers({
      registries,
      session,
      windows: {
        openEditor: () => Promise.resolve(null),
        openSceneWindow: () => null,
        focusScene: () => false,
        switchScene: () => true,
        noteScene: () => undefined,
        isSceneOpenElsewhere: () => false,
        editorContents: () => editors,
        projectOf: () => path,
        pickPaths: () => Promise.resolve([]),
        showItemInFolder: () => undefined,
      },
      appData,
      appSettings,
      trace: () => undefined,
    }),
    register,
  );
  const { host } = createBackendHost({
    registries,
    playerRoots: [],
    project: () => session.requireProject(),
    appData,
    settings: appSettings,
    send: (name, value) => {
      for (const editor of editors) editor.send(name, value);
    },
    showInFileManager: () => undefined,
    trace: () => undefined,
  });
  serveContributed(
    registries,
    host,
    { ask: () => Promise.resolve(0), pickSavePath: () => Promise.resolve(null), pickFolder: () => Promise.resolve(folder) },
    register,
  );

  /** A window: the client its preload builds, and the calls it made, by their wire names. */
  const openBridge = (): { bridge: StudioBridge; calls: readonly string[] } => {
    const calls: string[] = [];
    const listeners = new Map<string, Set<(value: unknown) => void>>();
    const sender: Sender = {
      id: editors.length + 1,
      isDestroyed: () => false,
      // Later than the send, as between two processes.
      send: (channel, payload) => {
        const copy = crossed(payload);
        setTimeout(() => listeners.get(channel)?.forEach((listener) => listener(copy)), 0);
      },
    };
    const transport: HostTransport = {
      invoke: async (name, args) => {
        calls.push(name);
        const handle = assertDefined(served.get(name), `a handler on ${name}`);
        return crossed(await handle({ sender }, args.map(crossed)));
      },
      send: () => undefined,
      on: (name, listener) => {
        const heard = listeners.get(name) ?? new Set();
        listeners.set(name, heard.add(listener));
        return () => heard.delete(listener);
      },
      pathForFile: (file) => file.name,
    };
    editors.push(sender);
    return { bridge: createStudioBridge(transport, IDENTITY), calls };
  };
  return { path, told, openBridge };
}
