import type { DeviceInfo, DeviceServerStatus } from '@three-studio/devices/host-api';
import { describe, expect, it, vi } from 'vitest';
import type { EditorServices } from '../../../packages/editor/src/services/services';
import { seed, testHost, testServices, type TestHost } from '../../../packages/editor/test/services';
import { devices as devicesService, liveReloadState } from '../src/editor/service';
import { builtInRegistries } from './windowRegistries';

/*
 * The device server as a window follows it: a change it hears wins over a
 * reading still on its way, a new launch takes the devices' lines out of the
 * Console, and a reload nobody asked for is said once.
 */

const TOKEN = 'abcdefghijKLMNOPQRST01';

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

const registries = builtInRegistries();

const STOPPED = status({ state: 'stopped', launch: null, urls: [], selectedUrl: null });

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

const IPHONE = { device: 'phone0000', name: 'iPhone', browser: 'Safari' };
const SHOUT = { ...IPHONE, lines: [{ level: 'log', text: 'Shout loaded', count: 1 }], dropped: 0 };

interface Following {
  readonly host: TestHost;
  readonly services: EditorServices;
  /** What `watch` returned: stops following. */
  readonly stop: () => void;
}

/** A window following the server, whose first reading the host answers with `reading`. */
function follow(reading: unknown): Following {
  const host = testHost({ 'contributed:devices.status': reading });
  const services = testServices({ registries, host: host.bridge });
  return { host, services, stop: devicesService.of(services).start() };
}

/** A window following a server it could not read: only what it hears counts. */
function followUnread(): Following {
  const host = testHost();
  const services = testServices({ registries, host: host.bridge });
  return { host, services, stop: devicesService.of(services).start() };
}

/**
 * Readings the host holds until the test answers them, the last asked first:
 * the reading a change overtakes.
 */
function pendingReadings() {
  const waiting: ((value: DeviceServerStatus) => void)[] = [];
  return {
    answer: () => new Promise<DeviceServerStatus>((resolve) => waiting.push(resolve)),
    asked: () => waiting.length,
    reply: (value: DeviceServerStatus) => waiting.at(-1)?.(value),
  };
}

/** Every promise already settled has run its callbacks: a reading answered has landed, or been dropped. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

const stateOf = ({ services }: Following) => devicesService.of(services).store.getState().status?.state;
const texts = ({ services }: Following) => services.console.store.getState().entries.map((entry) => entry.text);

describe('following the server', () => {
  it('keeps a change that arrived while the first reading was on its way', async () => {
    const readings = pendingReadings();
    const editor = follow(readings.answer);
    await vi.waitFor(() => expect(readings.asked()).toBe(1));

    editor.host.fire('contributed:devices.changed', status());
    readings.reply(STOPPED);
    await settle();

    expect(stateOf(editor)).toBe('running');
  });

  it('takes the first reading when nothing changed before it', async () => {
    const editor = follow(STOPPED);

    await vi.waitFor(() => expect(stateOf(editor)).toBe('stopped'));
  });

  it('hears nothing once it stops following', async () => {
    const editor = follow(STOPPED);
    await vi.waitFor(() => expect(stateOf(editor)).toBe('stopped'));

    editor.stop();
    editor.host.fire('contributed:devices.changed', status());
    editor.host.fire('contributed:devices.log', SHOUT);

    expect(stateOf(editor)).toBe('stopped');
    expect(texts(editor)).toEqual([]);
  });
});

describe('reading the server again', () => {
  it('keeps a change that arrived while the reading was on its way', async () => {
    const readings = pendingReadings();
    const editor = follow(readings.answer);
    await vi.waitFor(() => expect(readings.asked()).toBe(1));
    readings.reply(STOPPED);
    await vi.waitFor(() => expect(stateOf(editor)).toBe('stopped'));

    const refreshing = devicesService.of(editor.services).refresh();
    await vi.waitFor(() => expect(readings.asked()).toBe(2));
    editor.host.fire('contributed:devices.changed', status());
    readings.reply(STOPPED);
    await refreshing;

    expect(stateOf(editor)).toBe('running');
  });

  it('takes the reading when nothing changed meanwhile', async () => {
    const host = testHost({ 'contributed:devices.status': status({ address: '100.101.102.103' }) });
    const devices = devicesService.of(testServices({ registries, host: host.bridge }));
    seed(devices.store, { status: STOPPED });

    await devices.refresh();

    expect(devices.store.getState().status?.address).toBe('100.101.102.103');
  });
});

describe('the Console, one launch at a time', () => {
  const launched = (id: string) => status({ launch: { id, at: 1, sceneName: 'Level' } });

  it('keeps a device’s lines while its launch is current, and lets them go with the next, whichever window launched', () => {
    const editor = followUnread();
    const { host } = editor;
    host.fire('contributed:devices.changed', launched('launch-1'));
    editor.services.console.append('log', 'editor line');
    host.fire('contributed:devices.log', SHOUT);

    host.fire('contributed:devices.changed', launched('launch-1'));
    expect(texts(editor)).toEqual(['editor line', 'Shout loaded']);

    host.fire('contributed:devices.changed', launched('launch-2'));
    expect(texts(editor)).toEqual(['editor line']);
  });

  it('keeps them through a status with no launch', () => {
    const editor = followUnread();
    const { host } = editor;
    host.fire('contributed:devices.changed', launched('launch-1'));
    host.fire('contributed:devices.log', SHOUT);

    host.fire('contributed:devices.changed', STOPPED);

    expect(texts(editor)).toEqual(['Shout loaded']);
  });
});

describe('a device’s lines', () => {
  const read = ({ services }: Following) =>
    services.console.store.getState().entries.map(({ level, text, count, source }) => ({
      level,
      text,
      count,
      from: source?.label ?? null,
    }));

  it('reach the Console under the device’s label, and never through the console', () => {
    const editor = followUnread();
    const { host } = editor;
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];

    host.fire('contributed:devices.log', {
      ...IPHONE,
      lines: [
        { level: 'log', text: 'Shout loaded', count: 1 },
        { level: 'warn', text: 'careful', count: 1 },
        { level: 'error', text: 'Uncaught Error: late boom (scripts.js:57:13)', count: 2 },
      ],
      dropped: 0,
    });

    expect(read(editor)).toEqual([
      { level: 'log', text: 'Shout loaded', count: 1, from: 'iPhone · Safari' },
      { level: 'warn', text: 'careful', count: 1, from: 'iPhone · Safari' },
      {
        level: 'error',
        text: 'Uncaught Error: late boom (scripts.js:57:13)',
        count: 2,
        from: 'iPhone · Safari',
      },
    ]);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it('say once how many were dropped on the way', () => {
    const editor = followUnread();
    const { host } = editor;

    host.fire('contributed:devices.log', { ...IPHONE, lines: [], dropped: 120 });
    host.fire('contributed:devices.log', { ...IPHONE, lines: [{ level: 'log', text: 'after', count: 1 }], dropped: 1 });

    expect(read(editor)).toEqual([
      {
        level: 'warn',
        text: '120 lines from this device were dropped before reaching the editor: it logged more than the link carries.',
        count: 1,
        from: 'iPhone · Safari',
      },
      { level: 'log', text: 'after', count: 1, from: 'iPhone · Safari' },
      {
        level: 'warn',
        text: '1 line from this device was dropped before reaching the editor: it logged more than the link carries.',
        count: 1,
        from: 'iPhone · Safari',
      },
    ]);
  });
});

describe('a reload nobody asked for, in the Console', () => {
  const SAID =
    'iPhone · Safari: the page ended without warning and was reloaded — it most likely ran out of memory.';

  it('is said once as this window’s own line when a device’s count grows, never at the first reading', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // A reload before the window opened is the row's to show.
      const editor = follow(status({ devices: [device({ reloads: 1 })] }));
      await vi.waitFor(() => expect(stateOf(editor)).toBe('running'));
      expect(warn).not.toHaveBeenCalled();

      editor.host.fire('contributed:devices.changed', status({ devices: [device({ reloads: 2 })] }));
      expect(warn.mock.calls).toEqual([[SAID]]);

      const android = device({ id: 'phone0001', name: 'Android', browser: 'Chrome', reloads: 1 });
      editor.host.fire('contributed:devices.changed', status({ devices: [device({ reloads: 2 }), android] }));
      editor.host.fire('contributed:devices.changed', status({ devices: [device({ reloads: 2 }), android] }));
      expect(warn.mock.calls.map(([text]) => String(text).split(':')[0])).toEqual([
        'iPhone · Safari',
        'Android · Chrome',
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('what live reload is doing in this window', () => {
  const own = (id: string) => ({ id });

  it('is off while the setting is, whatever the server does', () => {
    expect(liveReloadState(false, status(), own('launch-1'), null)).toBe('off');
    expect(liveReloadState(false, null, own('launch-1'), null)).toBe('off');
  });

  it('is idle while the server is stopped, or runs with nothing launched', () => {
    expect(liveReloadState(true, status({ state: 'stopped', launch: null }), null, null)).toBe('idle');
    expect(liveReloadState(true, status({ launch: null }), own('launch-1'), null)).toBe('idle');
    expect(liveReloadState(true, null, own('launch-1'), null)).toBe('idle');
  });

  it('is elsewhere while the devices run another window’s launch', () => {
    expect(liveReloadState(true, status(), own('launch-9'), null)).toBe('elsewhere');
    expect(liveReloadState(true, status(), null, null)).toBe('elsewhere');
  });

  it('is paused by a refusal, and on otherwise', () => {
    expect(liveReloadState(true, status(), own('launch-1'), 'Scripts did not compile')).toBe('paused');
    expect(liveReloadState(true, status(), own('launch-1'), null)).toBe('on');
  });
});
