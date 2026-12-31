import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILD_LAYOUT, assertDefined, isRecord, writeDocument } from '@three-studio/core';
import { DEVICE_CHANNELS, DEVICE_EVENTS, type DeviceServerStatus } from '@three-studio/devices/host-api';
import { callHost, contributedName, createStudioBridge, listenHost, type HostHandle, type HostTransport } from '@three-studio/host-api';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createAppData } from '../../../apps/desktop/src/main/appData';
import { createAppSettings } from '../../../apps/desktop/src/main/appSettings';
import { createBackendHost, serveContributed } from '../../../apps/desktop/src/main/backend';
import type { CallEvent } from '../../../apps/desktop/src/main/ipc';
import { createSession } from '../../../apps/desktop/src/main/session';
import type { Windows } from '../../../apps/desktop/src/main/windows';
import { playerTemplates } from '../../../apps/desktop/test/templates';
import * as samples from '../../../test/samples/core';
import { deviceServerOf } from '../src/backend/channels';
import { builtInRegistries } from './registries';

/*
 * The devices' channels, from a window's call to the one server behind them:
 * the real client, the main's registries and a real device server, with
 * Electron's part — carry a call, carry an event, show a dialog — written out
 * here. What the server does with each call is `deviceServer.test.ts`'s.
 */

const registries = builtInRegistries();
samples.activate(registries);

/** A port nothing holds, below the range the system hands out to every other test's sockets. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const free = await new Promise<boolean>((resolve) => {
      const probe = createNetServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** The main's side for one test, a project open in it, and one window on it. */
async function desk() {
  const userData = await mkdtemp(join(tmpdir(), 'studio-devices-data-'));
  const devicesFile = join(userData, 'devices.json');
  await writeFile(devicesFile, JSON.stringify({ version: 2, token: 'abcdefghijKLMNOPQRST01', screenshotFolders: {} }), 'utf8');
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ version: 1, settings: { 'devices.port': await freePort() } }), 'utf8');
  const appData = createAppData(userData, () => undefined);
  const settings = createAppSettings(appData, registries, () => undefined);
  const playerRoots = [await playerTemplates()];
  const session = createSession({ registries, playerRoots, onAssetsChanged: () => undefined });
  const project = await session.create('Races', await mkdtemp(join(tmpdir(), 'studio-devices-')));

  const listeners = new Map<string, (value: unknown) => void>();
  const shown: string[] = [];
  const { host, projectLeft } = createBackendHost({
    registries,
    playerRoots,
    project: () => session.requireProject(),
    appData,
    settings,
    send: (name, value) => listeners.get(name)?.(structuredClone(value)),
    showInFileManager: (path) => void shown.push(path),
    trace: () => undefined,
  });

  const dialogs = {
    ask: vi.fn<Windows['ask']>(() => Promise.resolve(0)),
    pickSavePath: vi.fn<Windows['pickSavePath']>(() => Promise.resolve(null)),
    pickFolder: vi.fn<Windows['pickFolder']>(() => Promise.resolve(null)),
  };
  const served = new Map<string, HostHandle<CallEvent>>();
  serveContributed(registries, host, dialogs, (name, handle) => served.set(name, handle));
  const transport: HostTransport = {
    invoke: (name, args) =>
      assertDefined(served.get(name), `a handler on ${name}`)({ sender: { id: 7, isDestroyed: () => false, send: () => undefined } }, args),
    send: () => undefined,
    on: (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    pathForFile: () => '',
  };
  const window = createStudioBridge(transport, {
    platform: 'darwin',
    windowRole: 'editor',
    projectPath: project.path,
    sceneId: null,
    versions: { electron: 'test', chrome: 'test', node: 'test' },
    smoke: false,
  });
  // The server itself, asked for as the handlers ask, but on loopback, so that
  // a test wakes no firewall. `idle` leaves the first ask to a channel.
  const server = () => {
    const made = deviceServerOf(host, '127.0.0.1');
    onTestFinished(async () => {
      await made.stop();
    });
    return made;
  };
  return { host, project, window, served, server, dialogs, shown, devicesFile, projectLeft };
}

/** What a window would launch: the project's one scene, compact, which no writer of ours produces for a file. */
async function launchOf({ project }: Awaited<ReturnType<typeof desk>>) {
  const { scenes, sceneJson } = await project.load(null);
  const { id, name } = assertDefined(scenes[0], 'the project’s scene');
  return {
    // Read and written again as JSON, not as a document, whose Maps
    // `JSON.stringify` would write as `{}`.
    entry: { id, name, sceneJson: JSON.stringify(JSON.parse(sceneJson)) },
    libraries: {},
    settings: {},
  };
}

describe('what the main serves by contribution', () => {
  it("is every channel its registries hold, and the devices' table whole", async () => {
    // A table a handler's type held to be total; this is what holds it now.
    const { served } = await desk();
    expect([...served.keys()].sort()).toEqual(registries.channels.values().map(({ id }) => contributedName(id)).sort());
    expect([...served.keys()]).toEqual(expect.arrayContaining(Object.values(DEVICE_CHANNELS).map(({ name }) => contributedName(name))));
  });
});

describe('the device server', () => {
  it('is one for the process, made at its first use', async () => {
    const one = await desk();
    const made = one.server();
    const status = vi.spyOn(made, 'status');

    expect((await callHost(one.window, DEVICE_CHANNELS.status)).state).toBe('stopped');
    expect(status).toHaveBeenCalledTimes(1);
    expect(deviceServerOf(one.host)).toBe(made);

    const other = await desk();
    expect(other.server()).not.toBe(made);
  });

  it('tells its status and its devices’ lines as events, and stops when the project is left', async () => {
    const main = await desk();
    const server = main.server();
    const heard: DeviceServerStatus[] = [];
    listenHost(main.window, DEVICE_EVENTS.changed, (status) => heard.push(status));
    const logged = vi.fn();
    listenHost(main.window, DEVICE_EVENTS.log, logged);

    expect((await callHost(main.window, DEVICE_CHANNELS.start)).state).toBe('running');
    await vi.waitFor(() => expect(heard.map(({ state }) => state)).toEqual(['starting', 'running']));

    const logs = { device: 'abc12345', name: 'iPhone', browser: 'Safari', lines: [{ level: 'log' as const, text: 'hey', count: 1 }], dropped: 0 };
    main.host.tell(DEVICE_EVENTS.log, logs);
    expect(logged.mock.calls).toEqual([[logs]]);

    main.projectLeft();
    await vi.waitFor(() => expect(heard.at(-1)?.state).toBe('stopped'));
    expect((await server.status()).state).toBe('stopped');
  });
});

describe('a launch', () => {
  it('is refused with a document that is not one, before a phone is served anything', async () => {
    const main = await desk();
    main.server();
    const snapshot = await launchOf(main);
    const launch = (libraries: unknown) =>
      main.window.contributed.invoke(DEVICE_CHANNELS.launch.name, [{ ...snapshot, libraries }]);

    await expect(launch({ 'sample.tuning': { slow: samples.tuningOf(null) } })).rejects.toThrow(
      /^devices\.launch: arguments refused\n\[0\]\.libraries\.sample\.tuning\.slow: expected a string/,
    );
    // Text, and a tuning its kind refuses: named by the registries, where they are.
    const loud = writeDocument(registries, samples.tuningKind, { ...samples.tuningOf(null), gain: 0.25 }).replace('0.25', '"loud"');
    await expect(launch({ 'sample.tuning': { slow: loud } })).rejects.toThrow(
      /^The launch's documents\nsample\.tuning\.slow\..*gain: expected a finite number/,
    );
    expect((await callHost(main.window, DEVICE_CHANNELS.status)).launch).toBeNull();
  });

  it('serves the entry scene exactly as the window wrote it, and refuses an entry scene that is not text, at its place', async () => {
    const main = await desk();
    main.server();
    const snapshot = await launchOf(main);

    const status = assertDefined(await callHost(main.window, DEVICE_CHANNELS.launch, snapshot), 'the launch');

    const local = assertDefined(
      status.urls.find((url) => url.address === 'localhost'),
      'the address of this computer',
    ).url.replace('localhost', '127.0.0.1');
    const manifestUrl = `${local}${BUILD_LAYOUT.manifest}`;
    const build = await (await fetch(manifestUrl)).json();
    const served = await (await fetch(new URL(build.scenes[0].path, manifestUrl))).text();
    expect(served).toBe(snapshot.entry.sceneJson);

    const before = { ...snapshot, entry: { id: snapshot.entry.id, name: snapshot.entry.name, scene: {} } };
    await expect(main.window.contributed.invoke(DEVICE_CHANNELS.launch.name, [before])).rejects.toThrow(
      'devices.launch: arguments refused\n[0].entry.sceneJson: is missing',
    );
  });
});

describe('a device', () => {
  it('is named by its id, and by nothing else', async () => {
    const main = await desk();
    main.server();
    for (const channel of [DEVICE_CHANNELS.restart, DEVICE_CHANNELS.screenshot]) {
      await expect(main.window.contributed.invoke(channel.name, ['../x'])).rejects.toThrow(
        `${channel.name}: arguments refused\n[0]: expected a device id, found "../x"`,
      );
      await expect(main.window.contributed.invoke(channel.name, [{ device: 'abc12345' }])).rejects.toThrow(`${channel.name}: arguments refused`);
    }
  });
});

describe('what only the person at the window answers', () => {
  it('is whether another Three Studio may be quit, asked over the window that called', async () => {
    const main = await desk();
    const asked: boolean[] = [];
    vi.spyOn(main.server(), 'reclaimPort').mockImplementation(async (confirm) => {
      asked.push(await confirm({ pid: 4242, program: '/Applications/Three Studio.app', sameApp: true }, 7700));
      return main.server().status();
    });

    await callHost(main.window, DEVICE_CHANNELS.reclaimPort);
    main.dialogs.ask.mockResolvedValueOnce(1);
    await callHost(main.window, DEVICE_CHANNELS.reclaimPort);

    expect(asked).toEqual([false, true]);
    expect(main.dialogs.ask.mock.calls[0]).toEqual([
      7,
      {
        type: 'warning',
        buttons: ['Cancel', 'Quit It'],
        defaultId: 0,
        cancelId: 0,
        message: 'Quit the other Three Studio?',
        detail:
          'It holds port 7700 (process 4242: /Applications/Three Studio.app). Quitting it closes its windows, ' +
          'and whatever it has not saved is lost.',
      },
    ]);
  });

  it('is where a screenshot goes, or that it goes nowhere', async () => {
    const main = await desk();
    vi.spyOn(main.server(), 'screenshot').mockImplementation(async (_device, choose) => {
      const path = await choose('/projects/Races/Screenshots/Level.png');
      return path === null ? null : { path, width: 3, height: 2, bytes: 1 };
    });

    expect(await callHost(main.window, DEVICE_CHANNELS.screenshot, 'abc12345')).toBeNull();
    main.dialogs.pickSavePath.mockResolvedValueOnce('/shots/Mine.png');
    expect(await callHost(main.window, DEVICE_CHANNELS.screenshot, 'abc12345')).toMatchObject({ path: '/shots/Mine.png' });

    expect(main.dialogs.pickSavePath.mock.calls[0]).toEqual([
      7,
      {
        title: 'Save Screenshot',
        defaultPath: '/projects/Races/Screenshots/Level.png',
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      },
    ]);
  });
});

describe('a screenshot shown in the file manager', () => {
  it('is one this session saved, and no other file', async () => {
    const main = await desk();
    const saved = join(tmpdir(), 'Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png');
    vi.spyOn(main.server(), 'hasSaved').mockImplementation((path) => path === saved);

    await expect(callHost(main.window, DEVICE_CHANNELS.revealScreenshot, join(tmpdir(), 'other.png'))).rejects.toThrow(
      'That file was not saved by this session.',
    );
    await expect(main.window.contributed.invoke(DEVICE_CHANNELS.revealScreenshot.name, [{ path: saved }])).rejects.toThrow(
      'devices.revealScreenshot: arguments refused',
    );
    expect(main.shown).toEqual([]);

    await callHost(main.window, DEVICE_CHANNELS.revealScreenshot, saved);
    expect(main.shown).toEqual([saved]);
  });
});

describe('a new device link', () => {
  it('changes nothing in the file but the token', async () => {
    const main = await desk();
    main.server();
    const found: unknown = JSON.parse(await readFile(main.devicesFile, 'utf8'));

    await callHost(main.window, DEVICE_CHANNELS.regenerateToken);

    const written: unknown = JSON.parse(await readFile(main.devicesFile, 'utf8'));
    expect(written).toEqual({ version: 2, token: expect.any(String), screenshotFolders: {} });
    expect(isRecord(written) && isRecord(found) && written['token'] !== found['token']).toBe(true);
  });
});
