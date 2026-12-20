import { describe, expect, it } from 'vitest';
import {
  decodeDeviceLogs,
  decodeDeviceScreenshot,
  decodeDeviceServerStatus,
  decodeLayoutPreferences,
  emptyLayoutPreferences,
  fixedId,
  shortcutsBindings,
  type Decoded,
  type DeviceInfo,
  type DeviceServerStatus,
} from '../src/index';

/*
 * What the host and a window say about devices and preferences, decoded where
 * it arrives: what the server and the stores make reads back as itself, and a
 * wrong value is refused at its path.
 */

const crossed = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

const phone: DeviceInfo = {
  id: 'd1',
  name: 'iPhone',
  browser: 'Safari 18',
  userAgent: 'Mozilla/5.0',
  address: '192.168.1.20',
  screen: { width: 390, height: 844, dpr: 3 },
  secureContext: true,
  launch: 'launch-1',
  state: 'running',
  backend: 'webgpu',
  error: null,
  connected: true,
  stats: {
    fps: 60,
    p95: 17,
    frames: 600,
    drawCalls: 40,
    triangles: 12_000,
    textures: 8,
    gpuMemory: 1_000_000,
    pixelRatio: 2,
    width: 780,
    height: 1688,
    pinned30: false,
  },
  reloads: 0,
};

function running(): DeviceServerStatus {
  return {
    state: 'running',
    transport: 'https',
    port: 7700,
    requestedPort: 7700,
    portHolder: { pid: 42, program: 'node', sameApp: false },
    urls: [{ address: '192.168.1.10', label: 'en0', url: 'https://192.168.1.10:7700/?t=x' }],
    selectedUrl: 'https://192.168.1.10:7700/?t=x',
    launch: { id: 'launch-1', at: 1, sceneName: 'Level 1' },
    reachedFromNetwork: true,
    address: '192.168.1.10',
    devices: [phone, { ...phone, id: 'd2', backend: null, stats: null, state: 'failed', error: 'boom' }],
    certificate: { fingerprint: 'AB:CD', renewed: false, refusedBy: ['Safari'] },
  };
}

describe('the device server status', () => {
  it('reads back as itself, running or stopped with its error', () => {
    expect(decodeDeviceServerStatus(crossed(running()))).toEqual({ ok: true, value: running() });
    const failed: DeviceServerStatus = {
      ...running(),
      state: 'error',
      error: 'EADDRINUSE',
      portHolder: null,
      launch: null,
      certificate: null,
      devices: [],
    };
    expect(decodeDeviceServerStatus(crossed(failed))).toEqual({ ok: true, value: failed });
  });

  it('refuses a wrong value at its path', () => {
    const status = { ...running(), state: 'paused', devices: [{ ...phone, screen: { width: 1 } }] };
    expect(faults(decodeDeviceServerStatus(status, ['reply']))).toEqual([
      'reply.state: expected one of "stopped", "starting", "running", "error", found "paused"',
      'reply.devices.0.screen.height: is missing',
      'reply.devices.0.screen.dpr: is missing',
    ]);
  });
});

describe('device logs and screenshots', () => {
  it('read back as themselves, and refuse a level they do not know', () => {
    const logs = { device: 'd1', name: 'iPhone', browser: 'Safari', lines: [{ level: 'warn', text: 'slow', count: 2 }], dropped: 0 };
    expect(decodeDeviceLogs(crossed(logs))).toEqual({ ok: true, value: logs });
    expect(faults(decodeDeviceLogs({ ...logs, lines: [{ level: 'debug', text: '', count: 1 }] }))).toEqual([
      'lines.0.level: expected one of "log", "warn", "error", found "debug"',
    ]);
    const shot = { path: '/shots/a.png', width: 390, height: 844, bytes: 1000 };
    expect(decodeDeviceScreenshot(shot)).toEqual({ ok: true, value: shot });
  });
});

describe('the preferences', () => {
  it('read back as themselves, a dockview layout kept as found', () => {
    const layouts = {
      ...emptyLayoutPreferences(),
      working: { grid: { root: { type: 'branch' } }, panels: {} },
      templates: [{ id: 't1', name: 'Wide', layout: { anything: [1, 'two'] }, savedAt: 3 }],
    };
    expect(decodeLayoutPreferences(crossed(layouts))).toEqual({ ok: true, value: layouts });
    expect(decodeLayoutPreferences(emptyLayoutPreferences())).toEqual({ ok: true, value: emptyLayoutPreferences() });

    const bindings = { 'Mod+Z': fixedId('command', 'undo'), 'Mod+Y': null };
    expect(shortcutsBindings.decode(crossed(bindings), ['shortcuts.bindings'])).toEqual({ ok: true, value: bindings });
  });

  it('refuse a binding to neither a command nor null, and a template without its name', () => {
    expect(faults(shortcutsBindings.decode({ 'Mod+Z': 3 }, ['shortcuts.bindings']))).toEqual([
      'shortcuts.bindings.Mod+Z: expected a command id or null, found 3',
    ]);
    expect(faults(decodeLayoutPreferences({ working: null, templates: [{ id: 't', layout: {}, savedAt: 1 }] }))).toEqual([
      'templates.0.name: is missing',
    ]);
  });
});
