import { devicesAddress, devicesLaunchMaxPixelRatio, devicesPort, devicesTransport } from '@three-studio/devices/core';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppData } from '../../../apps/desktop/src/main/appData';
import { createAppSettings } from '../../../apps/desktop/src/main/appSettings';
import { createDeviceToken, decodeDevicesFile, isUsableDeviceToken } from '../src/backend/devicesFile';
import { builtInRegistries } from './registries';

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

describe('the settings a window chooses', () => {
  const TOKEN_FILE = JSON.stringify({ version: 2, token: 'abcdefghijKLMNOPQRST01', screenshotFolders: {} });

  async function files() {
    const folder = await mkdtemp(join(tmpdir(), 'studio-device-settings-'));
    const [devices, settings] = [join(folder, 'devices.json'), join(folder, 'settings.json')];
    await writeFile(devices, TOKEN_FILE, 'utf8');
    await writeFile(settings, JSON.stringify({ version: 1, settings: { 'devices.port': 7701 } }), 'utf8');
    const kept = createAppSettings(createAppData(folder, () => undefined), builtInRegistries(), () => undefined);
    return { devices, settings, kept };
  }

  it('are never the token: it is no setting, and nothing is written', async () => {
    // The token is the one secret a phone's link carries; a script that could
    // set it would hold a link it already knows.
    const { devices, settings, kept } = await files();
    const before = await readFile(settings, 'utf8');
    await expect(kept.set({ 'devices.token': 'ZYXWVUTSRQPONMLKJIHGFEDCBA', 'devices.port': 70000 })).rejects.toThrow(
      /devices\.token: is no application setting this version registers[\s\S]*devices\.port: must be a whole number from 1 to 65535/,
    );
    expect(await readFile(devices, 'utf8')).toBe(TOKEN_FILE);
    expect(await readFile(settings, 'utf8')).toBe(before);
  });

  it('are an address, a transport and live reload', async () => {
    const { devices, settings, kept } = await files();
    const chosen = { 'devices.address': '192.168.1.42', 'devices.transport': 'https', 'devices.liveReload': true };
    await kept.set(chosen);

    expect(JSON.parse(await readFile(settings, 'utf8')).settings).toEqual({ 'devices.port': 7701, ...chosen });
    expect(await readFile(devices, 'utf8')).toBe(TOKEN_FILE);
  });
});
