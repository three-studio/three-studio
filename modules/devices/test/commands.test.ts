import {
  PROJECT_FORMAT_VERSION,
  assertDefined,
  createEmptyScene,
  createEntity,
  noOverrides,
  fixedId,
  prefabKind,
  writeDocument,
  type ProjectFile,
  type Setting,
} from '@three-studio/core';
import { devicesLaunchForceWebGL, devicesLaunchMaxPixelRatio, devicesLaunchStats, devicesLiveReload } from '@three-studio/devices/core';
import { encodeLaunchSnapshot, DEVICE_CHANNELS, type DeviceInfo, type DeviceServerStatus } from '@three-studio/devices/host-api';
import { contributedName } from '@three-studio/host-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefabWith, settingsWith } from '../../../packages/core/test/fixtures';
import { currentContext } from '../../../packages/editor/src/commands/command';
import type { EditorServices } from '../../../packages/editor/src/services/services';
import { readPlayInputs } from '../../../packages/editor/src/viewport/PlaySession';
import { assetEntry } from '../../../packages/editor/test/editRig';
import { assetsHost, lateAssets, seed, testHost, testServices } from '../../../packages/editor/test/services';
import {
  captureDevice,
  captureDevices,
  captureFrames,
  chooseDeviceAddress,
  chooseDevicePort,
  chooseDeviceTransport,
  copyDeviceLink,
  copyLink,
  deviceServerPort,
  launchOnDevices,
  launchProject,
  launchSnapshot,
  makeNewLink,
  newDeviceLink,
  openDevicePage,
  openPage,
  reclaimDevicePort,
  relaunchOnDevices,
  restartDevice,
  setLaunchOption,
  setLiveReload,
  stopDeviceServer,
  takeBackPort,
  toggleDeviceStats,
  toggleForceWebGL,
  toggleLiveReload,
} from '../src/editor/commands';
import { devices as devicesService, liveReloadState } from '../src/editor/service';
import { builtInRegistries } from './windowRegistries';

const registries = builtInRegistries();

/*
 * The device server's gestures, against a bridge written by hand: what each
 * sends to the main process, and what a person is told — in a toast, which
 * goes, and in the Console, which keeps the links.
 */

const TOKEN = 'abcdefghijKLMNOPQRST01';
const SCENE_ID = fixedId('scene', 'scene-1');

function status(overrides: Partial<DeviceServerStatus> = {}): DeviceServerStatus {
  const port = overrides.port ?? 7700;
  return {
    state: 'running',
    transport: 'http',
    port,
    requestedPort: 7700,
    portHolder: null,
    urls: [
      { address: '192.168.1.42', label: 'en0', url: `http://192.168.1.42:${port}/${TOKEN}/` },
      { address: '100.101.102.103', label: 'Tailscale', url: `http://100.101.102.103:${port}/${TOKEN}/` },
      { address: 'localhost', label: 'This computer', url: `http://localhost:${port}/${TOKEN}/` },
    ],
    selectedUrl: `http://192.168.1.42:${port}/${TOKEN}/`,
    launch: { id: 'launch-1', at: 1, sceneName: 'Level' },
    reachedFromNetwork: false,
    address: null,
    devices: [],
    certificate: null,
    ...overrides,
  };
}

type Answers = Partial<Record<HostCall, (...args: unknown[]) => Promise<unknown>>>;

/** What the device server answers with an invoke: every channel of `DEVICE_CHANNELS`. */
type DeviceCall = keyof typeof DEVICE_CHANNELS;
/** The device calls, and the write of Three Studio's settings, where the device server's are. */
type HostCall = DeviceCall | 'setApplication';

const DEVICE_CALLS: readonly DeviceCall[] = [
  'status',
  'start',
  'stop',
  'launch',
  'reclaimPort',
  'regenerateToken',
  'restart',
  'screenshot',
  'revealScreenshot',
];

/** What the host answers each device call with: set by each test, through `install`. */
const answer = vi.fn<(method: HostCall, args: readonly unknown[]) => unknown>();

/** One host for the file, whose device calls reach `answer` and whose replies are decoded as the window's are. */
const host = testHost({
  ...Object.fromEntries(DEVICE_CALLS.map((method) => [contributedName(DEVICE_CHANNELS[method].name), (...args: unknown[]) => answer(method, args)])),
  'settings:setApplication': (...args: unknown[]) => answer('setApplication', args),
});

/**
 * A device setting written, as the main process answers it — what the file
 * then holds —, then the status of a server that has followed it.
 */
function saved(after: () => Promise<DeviceServerStatus>): Answers {
  return { setApplication: async (change) => change, status: after };
}

/** This window's settings, as Three Studio's settings hold them. */
function holding(...overrides: readonly (readonly [Setting<unknown>, unknown])[]): void {
  seed(services.settings.store, { application: settingsWith(...overrides) });
}
const services = testServices({ registries, host: host.bridge });

/** A window of its own on Windows, its device calls answered by wire name, its project open. */
function onWindows(answers: Readonly<Record<string, unknown>>): EditorServices {
  const windows = testServices({ registries, host: testHost(answers, { platform: 'win32' }).bridge });
  openProject(windows);
  return windows;
}

interface Bridge {
  /** Every device call made since `install`, by method. */
  readonly calls: readonly { readonly method: string; readonly args: readonly unknown[] }[];
  /** What `window.open` was asked to open. */
  readonly opened: unknown[][];
}

/** The host's device calls answering as told, and any other refused by name; `window.open` kept. */
function install(answers: Answers): Bridge {
  const from = host.invoked.length;
  answer.mockImplementation((method, args) => {
    const reply = answers[method];
    if (reply === undefined) throw new Error(`devices.${method} was not expected`);
    return reply(...args);
  });
  const opened: unknown[][] = [];
  vi.stubGlobal('window', { open: (...args: unknown[]) => void opened.push(args) });
  return {
    get calls() {
      return host.invoked.slice(from).map(([name, args]) => ({ method: name.replace(/^(contributed:devices\.|settings:)/, ''), args }));
    },
    opened,
  };
}

const project: ProjectFile = {
  version: PROJECT_FORMAT_VERSION,
  name: 'Races',
  engineVersion: '0.1.0',
  startScene: SCENE_ID,
  settings: {},
};

function openProject(editor: EditorServices): void {
  seed(editor.project.store, {
    summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
    project,
    sceneId: SCENE_ID,
    scenes: [{ id: SCENE_ID, name: 'Level', path: 'scenes/Level.scene.json', shadowedBy: null }],
  });
}

function device(overrides: Partial<DeviceInfo> = {}): DeviceInfo {
  return {
    id: 'phone0000',
    name: 'iPhone',
    browser: 'Safari',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    address: '192.168.1.20',
    screen: { width: 393, height: 852, dpr: 3 },
    secureContext: false,
    launch: 'launch-1',
    state: 'booting',
    backend: null,
    error: null,
    connected: true,
    stats: null,
    reloads: 0,
    ...overrides,
  };
}

/** The toasts of a window: the module's, unless a test made one on another platform. */
const toasts = (window: EditorServices = services) => window.notifications.store.getState().toasts;
const lastToast = (window: EditorServices = services) => assertDefined(toasts(window).at(-1), 'a toast');
const lastEntry = (window: EditorServices = services) =>
  assertDefined(window.console.store.getState().entries.at(-1), 'a Console entry');
/** The last toast's first action, as a click reaches it. */
const firstAction = () => assertDefined(lastToast().actions?.[0], 'the toast’s action');
/** What a command is asked and run against: the selection as it stands, which no device gesture reads. */
const context = () => currentContext(registries, services);

beforeEach(() => {
  services.notifications.clear();
  services.console.clear();
  seed(devicesService.of(services).store, devicesService.of(services).store.getInitialState());
  seed(services.settings.store, { application: noOverrides() });
  install({});
  services.dialogs.cancel();
  services.documents.load(createEmptyScene());
  openProject(services);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Launch on Devices', () => {
  it('sends what Play started from while it runs, and what Play would run now otherwise', () => {
    const pressed = readPlayInputs(services);
    services.play.setRunning(pressed);
    expect(launchSnapshot(services)).toBe(pressed);

    services.play.setRunning(null);
    expect(launchSnapshot(services)).not.toBe(pressed);
    expect(launchSnapshot(services).entry.scene).toBe(services.documents.content());
  });

  it('sends what Play would run, read the way a launch reads it', async () => {
    const bridge = install({ launch: async () => status() });

    await launchProject(registries, services);

    expect(bridge.calls.map((call) => call.method)).toEqual(['launch']);
    expect(bridge.calls[0]?.args[0]).toEqual(encodeLaunchSnapshot(registries, launchSnapshot(services)));
  });

  // A project opened for the first time lists its assets once the copies of its
  // large files are made: sent before that, a launch held no prefab.
  it('waits for the assets that are not listed yet', async () => {
    const CRATE = fixedId('asset', 'crate');
    const root = createEntity('Crate');
    const crate = { ...prefabWith('Crate', [root], root.entity.id), id: CRATE };
    const late = lateAssets({
      assets: [assetEntry(registries, CRATE, 'prefab', 'assets/prefabs/Crate.prefab.json')],
      documents: { prefab: { [CRATE]: writeDocument(registries, prefabKind, crate) } },
    });
    const sent: unknown[] = [];
    const launch = (snapshot: unknown) => {
      sent.push(snapshot);
      return status();
    };
    const window = testServices({ registries, host: assetsHost(late.held, () => ({ [contributedName(DEVICE_CHANNELS.launch.name)]: launch })).bridge });
    openProject(window);
    void window.assets.refresh();

    const launched = launchProject(registries, window);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([]);

    late.land();
    await launched;
    expect(window.assets.library(prefabKind).documents.size).toBe(1);
    expect(sent).toEqual([encodeLaunchSnapshot(registries, launchSnapshot(window))]);
  });

  it('keeps the launch it made, with the snapshot it sent, once it is current', async () => {
    const bridge = install({
      launch: async () => status({ launch: { id: 'launch-7', at: 7, sceneName: 'Level' } }),
    });

    await launchProject(registries, services);

    const own = devicesService.of(services).store.getState().ownLaunch;
    expect(own?.id).toBe('launch-7');
    // Kept as the window has it, though it crossed the bridge written as text.
    expect(own && encodeLaunchSnapshot(registries, own.snapshot)).toEqual(bridge.calls[0]?.args[0]);
  });

  it('leaves nothing behind when a newer launch or a stop dropped it', async () => {
    // The newer launch reports for itself, and a stop was asked for.
    install({ launch: async () => null });

    await launchProject(registries, services);

    expect(toasts()).toEqual([]);
    expect(services.console.store.getState().entries).toEqual([]);
    expect(devicesService.of(services).store.getState().ownLaunch).toBeNull();
  });

  it('shows the link to type, and keeps every link in the Console', async () => {
    install({ launch: async () => status() });

    await launchProject(registries, services);

    expect(toasts()).toHaveLength(1);
    expect(lastToast()).toMatchObject({
      kind: 'success',
      title: 'Launched “Level”',
      description: `http://192.168.1.42:7700/${TOKEN}/`,
    });
    const entry = lastEntry();
    expect(entry.level).toBe('log');
    expect(entry.text).toContain(`http://192.168.1.42:7700/${TOKEN}/`);
    expect(entry.text).toContain(`http://100.101.102.103:7700/${TOKEN}/`);
    expect(entry.text).toContain(`http://localhost:7700/${TOKEN}/`);
    expect(entry.text).toContain('Tailscale');
  });

  it('counts the devices it restarted, and the Console names them', async () => {
    install({
      launch: async () =>
        status({
          devices: [
            device({ id: 'phone0001', address: '192.168.1.20' }),
            device({ id: 'phone0002', name: 'Android', browser: 'Chrome', address: '192.168.1.21' }),
            device({ id: 'phone0003', name: 'iPad', connected: false }),
          ],
        }),
    });

    await launchProject(registries, services);

    expect(lastToast().title).toBe('Launched “Level” on 2 devices');
    const entry = lastEntry().text;
    expect(entry).toContain('iPhone · Safari (192.168.1.20)');
    expect(entry).toContain('Android · Chrome (192.168.1.21)');
    expect(entry).not.toContain('iPad');
  });

  it('says how a phone joins when none was there to restart', async () => {
    install({ launch: async () => status() });

    await launchProject(registries, services);

    const hint = 'Open the link on a phone: it restarts on every launch.';
    expect(lastToast().title).toBe('Launched “Level”');
    expect(lastToast().details).toContain(hint);
    expect(lastEntry().text).toContain(hint);
  });

  it('says a phone accepts the certificate once, under HTTPS', async () => {
    install({ launch: async () => status({ transport: 'https' }) });

    await launchProject(registries, services);

    const hint =
      'Open the link on a phone and accept its certificate once: it restarts on every launch.';
    expect(lastToast().details).toContain(hint);
    expect(lastEntry().text).toContain(hint);
  });

  it('no longer asks for each page to be reloaded', async () => {
    install({ launch: async () => status({ devices: [device()] }) });

    await launchProject(registries, services);

    expect(lastToast().details).not.toContain('Reload the page');
    expect(lastEntry().text).not.toContain('Reload the page');
  });

  it('warns about a port another Three Studio holds, and offers to quit it', async () => {
    const slid = status({
      port: 7701,
      portHolder: { pid: 4242, program: '/Applications/Three Studio.app/Contents/MacOS/Three Studio', sameApp: true },
    });
    const bridge = install({ launch: async () => slid, reclaimPort: async () => status() });
    seed(devicesService.of(services).store, { status: slid });

    await launchProject(registries, services);

    const toast = lastToast();
    expect(toast.kind).toBe('warning');
    expect(toast.description).toBe(
      'Port 7700 is held by another Three Studio (process 4242), so devices are served on 7701.',
    );
    expect(toast.details).toContain(`http://192.168.1.42:7701/${TOKEN}/`);
    expect(lastEntry().level).toBe('warn');

    const quit = assertDefined(
      toast.actions?.find((action) => action.label === 'Quit the Other Three Studio'),
      'Quit the Other Three Studio',
    );
    quit.onClick();
    await vi.waitFor(() => expect(lastToast().kind).toBe('success'));

    expect(bridge.calls.map((call) => call.method)).toEqual(['launch', 'reclaimPort']);
    // The same toast, become the launch's success at the kept port.
    expect(toasts()).toHaveLength(1);
    expect(lastToast().description).toBe(`http://192.168.1.42:7700/${TOKEN}/`);
  });

  it('names a holder it will not quit, and says in the Console how to find it', async () => {
    install({
      launch: async () =>
        status({ port: 7701, portHolder: { pid: 99, program: '/usr/local/bin/node', sameApp: false } }),
    });

    await launchProject(registries, services);

    expect(lastToast().kind).toBe('warning');
    expect(lastToast().description).toContain('node (process 99)');
    // Nothing offers to quit it: the only action is the code.
    expect(lastToast().actions?.map((action) => action.label)).toEqual(['Show QR Code']);
    expect(lastEntry().text).toContain('lsof -nP -iTCP:7700 -sTCP:LISTEN');
  });

  it('gives the Windows command on Windows', async () => {
    const windows = onWindows({ 'contributed:devices.launch': status({ port: 7701 }) });
    await launchProject(registries, windows);

    expect(lastToast(windows).description).toContain('another program');
    expect(lastEntry(windows).text).toContain('netstat -ano | findstr :7700');
  });

  it('warns when only this computer can reach the server', async () => {
    install({
      launch: async () =>
        status({
          urls: [{ address: 'localhost', label: 'This computer', url: `http://localhost:7700/${TOKEN}/` }],
          selectedUrl: `http://localhost:7700/${TOKEN}/`,
        }),
    });

    await launchProject(registries, services);

    expect(lastToast().kind).toBe('warning');
    expect(lastToast().description).toBe('No network address — only this computer can reach it.');
    expect(lastToast().details).toContain(`http://localhost:7700/${TOKEN}/`);
  });

  it('says why it was refused, without the wrapper IPC puts around it', async () => {
    install({
      launch: async () => {
        throw new Error(
          "Error invoking remote method 'contributed:devices.launch': Error: Scripts did not compile:\nSpin.ts:1:28: Expected \"}\"",
        );
      },
    });

    await launchProject(registries, services);

    expect(toasts()).toHaveLength(1);
    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not launch on devices',
      description: 'Scripts did not compile:',
    });
    expect(lastToast().details).toBe('Scripts did not compile:\nSpin.ts:1:28: Expected "}"');
    expect(lastEntry().level).toBe('error');
    expect(lastEntry().text).toContain('Spin.ts:1:28');
    expect(lastEntry().text).not.toContain('Error invoking remote method');
  });
});

describe('relaunching, for live reload', () => {
  /** A launch made current, its id counted, and every device listed told of it. */
  function current(id: number, devices: DeviceInfo[]): DeviceServerStatus {
    return status({ launch: { id: `launch-${id}`, at: id, sceneName: 'Level' }, devices });
  }

  const PHONES = [
    device({ id: 'phone0001' }),
    device({ id: 'phone0002', name: 'Android', browser: 'Chrome', address: '192.168.1.21' }),
  ];

  const REFUSAL =
    "Error invoking remote method 'contributed:devices.launch': Error: Scripts did not compile:\nShout.ts:3:1: Expected \";\"";

  it('says so in one Console line, which the next relaunch folds into, and in no toast', async () => {
    let launches = 1;
    install({ launch: async () => current((launches += 1), PHONES) });

    await relaunchOnDevices(registries, services, launchSnapshot(services));

    expect(toasts()).toEqual([]);
    expect(lastEntry()).toMatchObject({
      level: 'log',
      text: 'Relaunched “Level” on 2 devices',
      count: 1,
    });

    const second = launchSnapshot(services);
    await relaunchOnDevices(registries, services, second);

    expect(services.console.store.getState().entries).toHaveLength(1);
    expect(lastEntry().count).toBe(2);
    expect(devicesService.of(services).store.getState().ownLaunch?.id).toBe('launch-3');
    expect(devicesService.of(services).store.getState().ownLaunch?.snapshot).toBe(second);
  });

  it('names no count when no device was there to restart', async () => {
    install({ launch: async () => current(2, []) });

    await relaunchOnDevices(registries, services, launchSnapshot(services));

    expect(lastEntry().text).toBe('Relaunched “Level”');
  });

  it('says nothing, and keeps the launch it had, when a newer launch or a stop dropped it', async () => {
    const mine = { id: 'launch-1', snapshot: launchSnapshot(services) };
    seed(devicesService.of(services).store, { ownLaunch: mine });
    install({ launch: async () => null });

    await relaunchOnDevices(registries, services, launchSnapshot(services));

    expect(toasts()).toEqual([]);
    expect(services.console.store.getState().entries).toEqual([]);
    expect(devicesService.of(services).store.getState().ownLaunch).toBe(mine);
  });

  it('pauses on a refusal, said once, until a launch from this window succeeds', async () => {
    let refuse = true;
    install({
      launch: async () => {
        if (refuse) throw new Error(REFUSAL);
        return current(2, PHONES);
      },
    });
    seed(devicesService.of(services).store, {
      status: current(1, PHONES),
      ownLaunch: { id: 'launch-1', snapshot: launchSnapshot(services) },
    });

    await relaunchOnDevices(registries, services, launchSnapshot(services));

    expect(toasts()).toHaveLength(1);
    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Live reload paused',
      description: 'Scripts did not compile:',
    });
    expect(lastToast().details).toBe('Scripts did not compile:\nShout.ts:3:1: Expected ";"');
    expect(lastToast().actions?.map((action) => action.label)).toEqual(['Launch']);
    expect(lastEntry()).toMatchObject({
      level: 'error',
      text: 'Live reload paused — the launch was refused: Scripts did not compile:\nShout.ts:3:1: Expected ";"',
    });
    const paused = devicesService.of(services).store.getState();
    expect(paused.liveReloadRefused).toBe('Scripts did not compile:\nShout.ts:3:1: Expected ";"');
    expect(liveReloadState(true, paused.status, paused.ownLaunch, paused.liveReloadRefused)).toBe('paused');

    refuse = false;
    firstAction().onClick();

    await vi.waitFor(() => expect(devicesService.of(services).store.getState().ownLaunch?.id).toBe('launch-2'));
    expect(devicesService.of(services).store.getState().liveReloadRefused).toBeNull();
  });
});

describe('the Console, one launch at a time', () => {
  const texts = () => services.console.store.getState().entries.map((entry) => entry.text);

  it('lets a device’s lines go before this window’s relaunch says so, which folds into the line before', async () => {
    let launches = 100;
    install({
      launch: async () =>
        status({
          launch: { id: `launch-${(launches += 1)}`, at: launches, sceneName: 'Level' },
          devices: [device()],
        }),
    });

    await relaunchOnDevices(registries, services, launchSnapshot(services));
    // A line from the phone, as the window's following of the server files it.
    services.console.appendMany({ id: 'phone0000', label: 'iPhone · Safari' }, [
      { level: 'log', text: 'Shout loaded', count: 1 },
    ]);
    expect(texts()).toEqual(['Relaunched “Level” on 1 device', 'Shout loaded']);

    await relaunchOnDevices(registries, services, launchSnapshot(services));

    expect(services.console.store.getState().entries.map(({ text, count }) => [text, count])).toEqual([
      ['Relaunched “Level” on 1 device', 2],
    ]);
  });
});

describe('turning live reload on and off', () => {
  it('writes the setting, says so, and lifts a pause', async () => {
    const bridge = install(saved(async () => status()));
    seed(devicesService.of(services).store, { liveReloadRefused: 'Scripts did not compile:' });

    await setLiveReload(services, true);

    expect(bridge.calls).toEqual([{ method: 'setApplication', args: [{ 'devices.liveReload': true }] }]);
    expect(services.settings.get(devicesLiveReload)).toBe(true);
    expect(lastToast()).toMatchObject({
      kind: 'info',
      title: 'Live reload on',
      description: 'Devices relaunch a second after each change, from the window that launched them.',
    });
    expect(devicesService.of(services).store.getState().liveReloadRefused).toBeNull();
  });

  it('turns it off, which leaves a pause where it was', async () => {
    const bridge = install(saved(async () => status()));
    seed(devicesService.of(services).store, { liveReloadRefused: 'Scripts did not compile:' });

    await setLiveReload(services, false);

    expect(bridge.calls).toEqual([{ method: 'setApplication', args: [{ 'devices.liveReload': false }] }]);
    expect(lastToast()).toMatchObject({ kind: 'info', title: 'Live reload off' });
    expect(devicesService.of(services).store.getState().liveReloadRefused).toBe('Scripts did not compile:');
  });

  it('says why it could not, without the wrapper IPC puts around it', async () => {
    install({
      setApplication: async () => {
        throw new Error("Error invoking remote method 'settings:setApplication': Error: EACCES: permission denied");
      },
    });

    await setLiveReload(services, true);

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not change live reload',
      description: 'EACCES: permission denied',
    });
    expect(lastEntry().level).toBe('error');
  });

  it('is a command whose label says what it would do, whether the server has been read or not', () => {
    const toggle = toggleLiveReload;

    expect(toggle.can(context())).toBe(true);
    expect(toggle.label(context())).toBe('Turn On Live Reload on Devices');

    holding([devicesLiveReload, true]);
    expect(toggle.label(context())).toBe('Turn Off Live Reload on Devices');
  });

  it('runs as the command turns it the other way', async () => {
    const bridge = install(saved(async () => status()));
    holding([devicesLiveReload, true]);

    await toggleLiveReload.run(context());

    expect(bridge.calls).toEqual([{ method: 'setApplication', args: [{ 'devices.liveReload': false }] }]);
  });
});

describe('the launch options', () => {
  const TWO_PHONES = [device(), device({ id: 'phone0001', name: 'Android', browser: 'Chrome' })];

  it('write the one option changed, and count the devices that restart on it', async () => {
    const bridge = install(saved(async () => status({ devices: TWO_PHONES })));

    await setLaunchOption(services, devicesLaunchForceWebGL, true);

    expect(bridge.calls).toEqual([
      { method: 'setApplication', args: [{ 'devices.launch.forceWebGL': true }] },
      { method: 'status', args: [] },
    ]);
    expect(lastToast()).toMatchObject({
      kind: 'info',
      title: 'WebGL2 forced on devices',
      description: '2 devices restart on it.',
    });
  });

  it('leave it to the devices that open the link when none is connected', async () => {
    install(saved(async () => status({ devices: [device({ connected: false })] })));

    await setLaunchOption(services, devicesLaunchForceWebGL, false);

    expect(lastToast()).toMatchObject({
      title: 'WebGL2 no longer forced',
      description: 'Devices that open the link use it.',
    });
  });

  it('take effect at the next launch while stopped, or before anything is launched', async () => {
    install(saved(async () => status({ state: 'stopped', launch: null })));
    await setLaunchOption(services, devicesLaunchForceWebGL, true);
    expect(lastToast()).toMatchObject({
      title: 'WebGL2 forced on devices',
      description: 'It takes effect at the next launch.',
    });

    install(saved(async () => status({ launch: null })));
    await setLaunchOption(services, devicesLaunchStats, true);
    expect(lastToast()).toMatchObject({
      title: 'Stats shown on devices',
      description: 'It takes effect at the next launch.',
    });
  });

  it('say the pixel ratio, the project’s included', async () => {
    install(saved(async () => status({ devices: TWO_PHONES })));

    await setLaunchOption(services, devicesLaunchMaxPixelRatio, '1');
    expect(lastToast().title).toBe('Pixel ratio on devices: 1×');

    await setLaunchOption(services, devicesLaunchMaxPixelRatio, 'project');
    expect(lastToast().title).toBe('Pixel ratio on devices: the project’s (2×)');
  });

  it('say stats are drawn or no longer, and that nothing restarts', async () => {
    install(saved(async () => status({ devices: TWO_PHONES })));

    await setLaunchOption(services, devicesLaunchStats, true);
    expect(lastToast()).toMatchObject({
      title: 'Stats shown on devices',
      description: 'Each device draws its numbers in a corner, without restarting.',
    });

    await setLaunchOption(services, devicesLaunchStats, false);
    expect(lastToast()).toMatchObject({ title: 'Stats hidden on devices', description: undefined });
  });

  it('say why they could not be changed, without the wrapper IPC puts around it', async () => {
    install({
      setApplication: async () => {
        throw new Error("Error invoking remote method 'settings:setApplication': Error: EACCES: permission denied");
      },
    });

    await setLaunchOption(services, devicesLaunchStats, true);

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not change the launch options',
      description: 'EACCES: permission denied',
    });
  });

  it('are two commands whose labels say what they would do, whether the server has been read or not', () => {
    const stats = toggleDeviceStats;
    const webgl = toggleForceWebGL;

    expect([stats.can(context()), webgl.can(context())]).toEqual([true, true]);
    expect([stats.label(context()), webgl.label(context())]).toEqual([
      'Show Stats on Devices',
      'Force WebGL2 on Devices',
    ]);

    holding([devicesLaunchForceWebGL, true], [devicesLaunchStats, true]);
    expect([stats.label(context()), webgl.label(context())]).toEqual([
      'Hide Stats on Devices',
      'Stop Forcing WebGL2 on Devices',
    ]);
  });

  it('run as the commands turn them the other way', async () => {
    const bridge = install(saved(async () => status()));
    holding([devicesLaunchForceWebGL, true], [devicesLaunchStats, true]);

    await toggleDeviceStats.run(context());
    await toggleForceWebGL.run(context());

    expect(bridge.calls.filter((call) => call.method === 'setApplication').map((call) => call.args)).toEqual([
      [{ 'devices.launch.stats': false }],
      [{ 'devices.launch.forceWebGL': false }],
    ]);
  });
});

describe('restarting one device', () => {
  it('asks the main process to restart that device, and says nothing when it does', async () => {
    const bridge = install({ restart: async () => status({ devices: [device({ state: 'booting' })] }) });

    await restartDevice(services, 'abc12345');

    expect(bridge.calls).toEqual([{ method: 'restart', args: ['abc12345'] }]);
    expect(toasts()).toEqual([]);
  });

  it('says why it was refused, without the wrapper IPC puts around it', async () => {
    install({
      restart: async () => {
        throw new Error(
          "Error invoking remote method 'contributed:devices.restart': Error: That device is not connected.",
        );
      },
    });

    await restartDevice(services, 'abc12345');

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not restart the device',
      description: 'That device is not connected.',
    });
    expect(lastEntry().level).toBe('error');
  });
});

describe('a screenshot on one device', () => {
  const shot = {
    path: '/projects/Races/Screenshots/Level — iPhone · Safari — 2026-10-01 at 14.32.05.png',
    width: 786,
    height: 1704,
    bytes: 2_100_000,
  };

  beforeEach(() => {
    seed(devicesService.of(services).store, {
      status: status({ devices: [device({ id: 'abc12345', state: 'running', backend: 'webgl' })] }),
    });
  });

  it('asks the main process for that device’s frame, and marks the device meanwhile', async () => {
    let meanwhile: readonly string[] = [];
    const bridge = install({
      screenshot: async () => {
        meanwhile = devicesService.of(services).store.getState().capturing;
        return shot;
      },
    });

    await captureDevice(services, 'abc12345');

    expect(bridge.calls).toEqual([{ method: 'screenshot', args: ['abc12345'] }]);
    expect(meanwhile).toEqual(['abc12345']);
    expect(devicesService.of(services).store.getState().capturing).toEqual([]);
  });

  it('waits in one toast, for the frame and then for where to save it', async () => {
    const answers: ((value: unknown) => void)[] = [];
    install({ screenshot: () => new Promise((resolve) => answers.push(resolve)) });

    const taking = captureDevice(services, 'abc12345');
    expect(toasts()).toHaveLength(1);
    expect(lastToast()).toMatchObject({
      kind: 'progress',
      title: 'Screenshot from iPhone · Safari',
      description: 'Waiting for its frame, then for where to save it…',
    });

    // The host hears the call at once, and answers it on a later turn.
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    for (const reply of answers) reply(shot);
    await taking;
    expect(toasts()).toHaveLength(1);
  });

  it('says where it was saved and how large it is, and shows it in the Finder', async () => {
    const bridge = install({ screenshot: async () => shot, revealScreenshot: async () => undefined });

    await captureDevice(services, 'abc12345');

    expect(lastToast()).toMatchObject({
      kind: 'success',
      title: 'Screenshot saved',
      description: '786×1704 · 2.1 MB',
      details: shot.path,
    });
    expect(lastToast().actions).toMatchObject([{ label: 'Show in Finder', primary: true }]);
    firstAction().onClick();
    expect(bridge.calls.at(-1)).toEqual({ method: 'revealScreenshot', args: [shot.path] });
    expect(lastEntry()).toMatchObject({
      level: 'log',
      text: `Screenshot from iPhone · Safari, 786×1704: ${shot.path}`,
    });
  });

  it("names the file manager in the platform's words", async () => {
    // The same toast on Windows: the label follows the platform rather than a
    // literal that said Finder everywhere.
    const windows = onWindows({ 'contributed:devices.screenshot': shot });
    seed(devicesService.of(windows).store, { status: devicesService.of(services).store.getState().status });

    await captureDevice(windows, 'abc12345');

    expect(lastToast(windows).actions).toMatchObject([{ label: 'Show in Explorer', primary: true }]);
  });

  it('leaves nothing behind when the person cancels the dialog', async () => {
    install({ screenshot: async () => null });

    await captureDevice(services, 'abc12345');

    expect(toasts()).toEqual([]);
    expect(services.console.store.getState().entries).toEqual([]);
    expect(devicesService.of(services).store.getState().capturing).toEqual([]);
  });

  it('says why no frame came, without the wrapper IPC puts around it', async () => {
    install({
      screenshot: async () => {
        throw new Error(
          "Error invoking remote method 'contributed:devices.screenshot': Error: No frame came back from " +
            'iPhone · Safari within 10 s. Is the game in front on the device?',
        );
      },
    });

    await captureDevice(services, 'abc12345');

    expect(toasts()).toHaveLength(1);
    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'No screenshot from iPhone · Safari',
      description:
        'No frame came back from iPhone · Safari within 10 s. Is the game in front on the device?',
    });
    expect(lastEntry().level).toBe('error');
    expect(devicesService.of(services).store.getState().capturing).toEqual([]);
  });
});

describe('Take Screenshots on Devices', () => {
  const shot = { path: '/shots/a.png', width: 3, height: 2, bytes: 70 };
  const devices = [
    device({ id: 'aaaa0000', state: 'running', backend: 'webgl' }),
    device({ id: 'bbbb0000', state: 'running', backend: 'webgpu', name: 'Android', browser: 'Chrome' }),
    device({ id: 'cccc0000', state: 'running', backend: 'webgl', connected: false }),
  ];

  it('asks every device that can give a frame, all at once', async () => {
    seed(devicesService.of(services).store, { status: status({ devices }) });
    const answers: ((value: unknown) => void)[] = [];
    const bridge = install({ screenshot: () => new Promise((resolve) => answers.push(resolve)) });

    const taking = captureFrames(services);
    expect(bridge.calls).toEqual([
      { method: 'screenshot', args: ['aaaa0000'] },
      { method: 'screenshot', args: ['bbbb0000'] },
    ]);

    await vi.waitFor(() => expect(answers).toHaveLength(2));
    for (const reply of answers) reply(shot);
    await taking;
  });

  it('does not ask again a device this window is already taking one of', async () => {
    seed(devicesService.of(services).store, { status: status({ devices }), capturing: ['aaaa0000'] });
    const bridge = install({ screenshot: async () => shot });

    await captureFrames(services);

    expect(bridge.calls).toEqual([{ method: 'screenshot', args: ['bbbb0000'] }]);
  });

  it('is offered once a status has been read, while a device can give a frame', () => {
    expect(captureDevices.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ devices: devices.slice(2) }) });
    expect(captureDevices.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ devices }) });
    expect(captureDevices.can(context())).toBe(true);
    expect(captureDevices.label(context())).toBe('Take Screenshots on Devices');
  });
});

describe('Device Server Port…', () => {
  it('refuses what cannot be listened on, and saves a port that can', async () => {
    seed(devicesService.of(services).store, { status: status() });
    const bridge = install(saved(async () => status({ port: 7800, requestedPort: 7800 })));

    const choosing = chooseDevicePort(services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().prompt).not.toBeNull());
    const prompt = assertDefined(services.dialogs.store.getState().prompt, 'the port’s prompt');
    const validate = assertDefined(prompt.validate, 'the port’s check');

    expect(prompt.defaultValue).toBe('7700');
    expect(validate('80')).not.toBeNull();
    expect(validate('abc')).not.toBeNull();
    expect(validate('70000')).not.toBeNull();
    expect(validate('7800')).toBeNull();
    services.dialogs.submit('7800');
    await choosing;

    expect(bridge.calls).toEqual([
      { method: 'setApplication', args: [{ 'devices.port': 7800 }] },
      { method: 'status', args: [] },
    ]);
    expect(lastToast().description).toBe(`http://192.168.1.42:7800/${TOKEN}/`);
  });
});

describe('Take Back Port', () => {
  it('says nothing when the person declines', async () => {
    const slid = status({ port: 7701, portHolder: { pid: 4242, program: null, sameApp: true } });
    seed(devicesService.of(services).store, { status: slid });
    install({ reclaimPort: async () => slid });

    await takeBackPort(services);

    expect(toasts()).toEqual([]);
  });

  it('says why not when the main process refuses', async () => {
    seed(devicesService.of(services).store, { status: status({ port: 7701 }) });
    install({
      reclaimPort: async () => {
        throw new Error(
          "Error invoking remote method 'contributed:devices.reclaimPort': Error: Port 7700 is still in use.",
        );
      },
    });

    await takeBackPort(services);

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not take back port 7700',
      description: 'Port 7700 is still in use.',
    });
  });
});

describe('what each gesture can do', () => {
  it('launches only with a project open', () => {
    expect(launchOnDevices.can(context())).toBe(true);
    seed(services.project.store, { summary: null });
    expect(launchOnDevices.can(context())).toBe(false);
  });

  it('stops only a server that runs, or is starting', () => {
    expect(stopDeviceServer.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ state: 'stopped', urls: [], selectedUrl: null }) });
    expect(stopDeviceServer.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ state: 'starting', urls: [], selectedUrl: null }) });
    expect(stopDeviceServer.can(context())).toBe(true);
    seed(devicesService.of(services).store, { status: status() });
    expect(stopDeviceServer.can(context())).toBe(true);
  });

  it('takes back only a port the server slid away from, and names it', () => {
    seed(devicesService.of(services).store, { status: status() });
    expect(reclaimDevicePort.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ port: 7701 }) });
    expect(reclaimDevicePort.can(context())).toBe(true);
    expect(reclaimDevicePort.label(context())).toBe('Take Back Port 7700');
  });

  it('lets the port be chosen whether or not the server runs', () => {
    expect(deviceServerPort.can(context())).toBe(true);
  });
});

const LOCAL_ONLY = {
  urls: [{ address: 'localhost', label: 'This computer', url: `http://localhost:7700/${TOKEN}/` }],
  selectedUrl: `http://localhost:7700/${TOKEN}/`,
};

/** `navigator.clipboard`, keeping what was written, or refusing as an unfocused window does. */
function clipboard(refuse = false): string[] {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        if (refuse) throw new DOMException('Document is not focused.', 'NotAllowedError');
        written.push(text);
      },
    },
  });
  return written;
}

describe('Copy Device Link', () => {
  it('copies the link a phone opens, and shows it', async () => {
    seed(devicesService.of(services).store, { status: status() });
    install({});
    const written = clipboard();

    await copyLink(services);

    expect(written).toEqual([`http://192.168.1.42:7700/${TOKEN}/`]);
    expect(lastToast()).toMatchObject({
      kind: 'info',
      description: `http://192.168.1.42:7700/${TOKEN}/`,
    });
  });

  it('cannot run while the server is stopped, nor while only this computer can reach it', () => {
    seed(devicesService.of(services).store, { status: status({ state: 'stopped', urls: [], selectedUrl: null }) });
    expect(copyDeviceLink.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status(LOCAL_ONLY) });
    expect(copyDeviceLink.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status() });
    expect(copyDeviceLink.can(context())).toBe(true);
  });

  it('says so when the clipboard refuses', async () => {
    seed(devicesService.of(services).store, { status: status() });
    install({});
    clipboard(true);

    await copyLink(services);

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not copy the device link',
      description: 'Document is not focused.',
    });
  });
});

describe('Open Device Page in Browser', () => {
  it('opens this computer’s link, not the network’s', () => {
    seed(devicesService.of(services).store, { status: status() });
    const bridge = install({});

    openPage(services);

    // `localhost` is a secure context to the browser, where a LAN address is not.
    expect(bridge.opened).toEqual([[`http://localhost:7700/${TOKEN}/`, '_blank', 'noopener']]);
  });

  it('can run while the server runs, network or not', () => {
    expect(openDevicePage.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status({ state: 'stopped', urls: [], selectedUrl: null }) });
    expect(openDevicePage.can(context())).toBe(false);
    seed(devicesService.of(services).store, { status: status(LOCAL_ONLY) });
    expect(openDevicePage.can(context())).toBe(true);
  });
});

describe('New Device Link…', () => {
  const FRESH = 'ZYXWVUTSRQPONMLKJIHGFE';

  async function answer(accept: boolean): Promise<void> {
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
    if (accept) services.dialogs.accept();
    else services.dialogs.cancel();
  }

  it('asks first, and does nothing when declined', async () => {
    const bridge = install({ regenerateToken: async () => status() });

    const making = makeNewLink(services);
    await vi.waitFor(() => expect(services.dialogs.store.getState().confirm).not.toBeNull());
    expect(services.dialogs.store.getState().confirm).toMatchObject({
      title: 'Make a new device link?',
      message:
        'The current link stops working at once. Every device that saved it — a bookmark, ' +
        'a home-screen icon — needs the new one.',
      confirmLabel: 'Make New Link',
      destructive: true,
    });
    await answer(false);
    await making;

    expect(bridge.calls).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it('makes one when accepted, and shows it', async () => {
    const renewed = status({
      urls: status().urls.map((url) => ({ ...url, url: url.url.replace(TOKEN, FRESH) })),
      selectedUrl: `http://192.168.1.42:7700/${FRESH}/`,
    });
    const bridge = install({ regenerateToken: async () => renewed });

    const making = makeNewLink(services);
    await answer(true);
    await making;

    expect(bridge.calls.map((call) => call.method)).toEqual(['regenerateToken']);
    expect(lastToast()).toMatchObject({
      kind: 'info',
      description: `http://192.168.1.42:7700/${FRESH}/`,
    });
    expect(lastEntry().text).toContain(`http://localhost:7700/${FRESH}/`);
  });

  it('says when it takes effect, while the server is stopped', async () => {
    install({
      regenerateToken: async () => status({ state: 'stopped', urls: [], selectedUrl: null }),
    });

    const making = makeNewLink(services);
    await answer(true);
    await making;

    expect(lastToast()).toMatchObject({
      kind: 'info',
      description: 'It takes effect when the server starts.',
    });
  });

  it('says why it was refused', async () => {
    install({
      regenerateToken: async () => {
        throw new Error("Error invoking remote method 'contributed:devices.regenerateToken': Error: EACCES");
      },
    });

    const making = makeNewLink(services);
    await answer(true);
    await making;

    expect(lastToast()).toMatchObject({ kind: 'error', description: 'EACCES' });
  });

  it('can always run', () => {
    expect(newDeviceLink.can(context())).toBe(true);
  });
});

describe('choosing the address', () => {
  it('saves the address picked, or gives the choice back to the server', async () => {
    const bridge = install(saved(async () => status()));

    await chooseDeviceAddress(services, '100.101.102.103');
    await chooseDeviceAddress(services, null);

    expect(bridge.calls).toEqual([
      { method: 'setApplication', args: [{ 'devices.address': '100.101.102.103' }] },
      { method: 'status', args: [] },
      { method: 'setApplication', args: [{ 'devices.address': '' }] },
      { method: 'status', args: [] },
    ]);
  });

  it('says why it was refused', async () => {
    install({
      setApplication: async () => {
        throw new Error("Error invoking remote method 'settings:setApplication': Error: EACCES");
      },
    });

    await chooseDeviceAddress(services, '100.101.102.103');

    expect(lastToast()).toMatchObject({ kind: 'error', description: 'EACCES' });
  });
});

describe('choosing the protocol', () => {
  /** The links of a server that went over to HTTPS. */
  const secure = (): DeviceServerStatus => {
    const running = status({ transport: 'https' });
    const urls = running.urls.map((url) => ({ ...url, url: url.url.replace('http:', 'https:') }));
    return { ...running, urls, selectedUrl: assertDefined(urls[0], 'a link').url };
  };

  it('saves HTTPS, and says connected devices follow while others need the new code', async () => {
    const bridge = install(saved(async () => secure()));

    await chooseDeviceTransport(services, 'https');

    expect(bridge.calls).toEqual([
      { method: 'setApplication', args: [{ 'devices.transport': 'https' }] },
      { method: 'status', args: [] },
    ]);
    expect(lastToast()).toMatchObject({
      kind: 'info',
      title: 'Serving devices over HTTPS',
      description:
        'Connected devices reopen the page by themselves, and each one asks once to accept ' +
        'the certificate. Any other device needs the new code.',
    });
    // Every link changed its scheme: the Console keeps the new ones.
    expect(lastEntry().text).toContain(`https://192.168.1.42:7700/${TOKEN}/`);
  });

  it('says connected devices follow back to HTTP', async () => {
    install(saved(async () => status()));

    await chooseDeviceTransport(services, 'http');

    expect(lastToast()).toMatchObject({
      kind: 'info',
      title: 'Serving devices over HTTP',
      description: 'Connected devices reopen the page by themselves.',
    });
  });

  it('says when it takes effect, while the server is stopped', async () => {
    install(saved(async () => status({ state: 'stopped', transport: 'https', urls: [], selectedUrl: null })));

    await chooseDeviceTransport(services, 'https');

    expect(lastToast()).toMatchObject({
      kind: 'info',
      title: 'Devices will be served over HTTPS',
      description: 'It takes effect when the server starts.',
    });
  });

  it('says why it was refused, without the wrapper IPC puts around it', async () => {
    install({
      setApplication: async () => {
        throw new Error(
          "Error invoking remote method 'settings:setApplication': " +
            'Error: Could not make the HTTPS certificate: EACCES',
        );
      },
    });

    await chooseDeviceTransport(services, 'https');

    expect(lastToast()).toMatchObject({
      kind: 'error',
      title: 'Could not change the protocol',
      description: 'Could not make the HTTPS certificate: EACCES',
    });
  });
});

describe('the code, from the launch toast', () => {
  const labels = () => (lastToast().actions ?? []).map((action) => action.label);

  it('is offered with a link a phone can open, and opens the popover', async () => {
    install({ launch: async () => status() });

    await launchProject(registries, services);

    expect(labels()).toEqual(['Show QR Code']);
    firstAction().onClick();
    expect(devicesService.of(services).store.getState().popoverOpen).toBe(true);
  });

  it('is not offered when only this computer can open the page', async () => {
    install({ launch: async () => status(LOCAL_ONLY) });

    await launchProject(registries, services);

    expect(labels()).toEqual([]);
  });

  it('sits beside quitting the other Three Studio, after a slide', async () => {
    install({
      launch: async () =>
        status({ port: 7701, portHolder: { pid: 4242, program: null, sameApp: true } }),
    });

    await launchProject(registries, services);

    expect(labels()).toEqual(['Quit the Other Three Studio', 'Show QR Code']);
  });
});
