import type { Decoded } from '@three-studio/core';
import {
  decodeDeviceLogs,
  decodeDeviceScreenshot,
  decodeDeviceServerStatus,
  type DeviceInfo,
  type DeviceServerStatus,
} from '@three-studio/devices/host-api';
import { describe, expect, it } from 'vitest';

/*
 * What the device server says to a window, decoded where it arrives: what the
 * server makes reads back as itself, and a wrong value is refused at its path.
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
