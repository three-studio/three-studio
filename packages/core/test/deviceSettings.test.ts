import {
  createDeviceToken,
  decodeDevicesFile,
  devicesAddress,
  devicesLaunchMaxPixelRatio,
  devicesPort,
  devicesTransport,
  isUsableDeviceToken,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';

/*
 * The device server's settings — a port a phone's bookmark names, the
 * protocol, the address its link is made of — and what the main process keeps
 * for the devices: the token that is the only thing standing between the
 * network and the project.
 */

describe('the device settings', () => {
  it('serve plain HTTP on port 7700, the link’s address the server’s choice, the project’s pixel ratio', () => {
    expect(devicesPort.default).toBe(7700);
    expect(devicesTransport.default).toBe('http');
    expect(devicesAddress.default).toBe('');
    expect(devicesLaunchMaxPixelRatio.default).toBe('project');
  });

  it('refuse a port no server can listen on, naming why', () => {
    expect(devicesPort.decode(7710, ['devices.port']).ok).toBe(true);
    for (const port of [0, 65536, 7700.5]) {
      expect(devicesPort.decode(port, ['devices.port'])).toEqual({
        ok: false,
        diagnostics: [{ code: 'field.invalid', message: 'must be a whole number from 1 to 65535', path: ['devices.port'] }],
      });
    }
  });

  it('take an IPv4 address the server could list, or none', () => {
    expect(devicesAddress.decode('192.168.1.20', []).ok).toBe(true);
    expect(devicesAddress.decode('', []).ok).toBe(true);
    for (const address of ['192.168.1', '192.168.1.256', '01.2.3.4', 'localhost']) {
      expect(devicesAddress.decode(address, []).ok).toBe(false);
    }
  });

  it('take a pixel-ratio cap of the closed set alone', () => {
    expect(devicesLaunchMaxPixelRatio.decode('1.5', []).ok).toBe(true);
    expect(devicesLaunchMaxPixelRatio.decode('1.25', []).ok).toBe(false);
    expect(devicesLaunchMaxPixelRatio.decode(2, []).ok).toBe(false);
  });
});

describe('the token', () => {
  it('is 22 characters, never the same twice', () => {
    const token = createDeviceToken();
    expect(token).toHaveLength(22);
    expect(isUsableDeviceToken(token)).toBe(true);
    expect(createDeviceToken()).not.toBe(token);
  });

  it('is replaced when too short to keep, or not writable in a URL as it is', () => {
    expect(isUsableDeviceToken('short')).toBe(false);
    expect(isUsableDeviceToken('a/b'.repeat(10))).toBe(false);
    expect(isUsableDeviceToken(42)).toBe(false);
  });
});

describe('devices.json’s content', () => {
  it('holds the token and each project’s screenshot folder', () => {
    expect(decodeDevicesFile({ token: 'x'.repeat(22), screenshotFolders: { '/a': '/shots' } })).toEqual({
      ok: true,
      value: { token: 'x'.repeat(22), screenshotFolders: { '/a': '/shots' } },
    });
  });

  it('refuses a setting there: the port moved to Three Studio’s settings', () => {
    const decoded = decodeDevicesFile({ token: 'x'.repeat(22), screenshotFolders: {}, port: 7710 });
    expect(decoded.ok).toBe(false);
  });
});
