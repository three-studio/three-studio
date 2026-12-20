import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isUsableDeviceToken } from '@three-studio/core';
import type { AppDataNotice } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import { createAppData } from '../src/main/appData';
import {
  ensureDevicesFile,
  rememberScreenshotFolder,
  renewDeviceToken,
  screenshotFolderOf,
} from '../src/main/devices/devicesFile';

/*
 * `devices.json`: the token a phone's bookmark names, and the screenshot
 * folders. A format moving must not take the token from a phone.
 */

const TOKEN = 'kept-token-0123456789ab';

async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'studio-devices-file-'));
  const said: AppDataNotice[] = [];
  const file = join(directory, 'devices.json');
  return { file, said, appData: createAppData(directory, (notice) => void said.push(notice)) };
}

async function onDisk(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

describe('devices.json', () => {
  it('is made at a start, with a new token, when there is none', async () => {
    const { appData, file, said } = await scratch();
    const { token } = await ensureDevicesFile(appData);

    expect(isUsableDeviceToken(token)).toBe(true);
    expect(await onDisk(file)).toEqual({ version: 2, token, screenshotFolders: {} });
    expect(said).toEqual([]);
  });

  it('keeps a version-1 file’s usable token, written again at 2, its settings not read, said once', async () => {
    const { appData, file, said } = await scratch();
    await writeFile(
      file,
      JSON.stringify({ version: 1, port: 7710, token: TOKEN, transport: 'https', screenshotFolders: { '/a': '/s' } }),
    );

    expect((await ensureDevicesFile(appData)).token).toBe(TOKEN);
    expect(await onDisk(file)).toEqual({ version: 2, token: TOKEN, screenshotFolders: {} });
    expect((await ensureDevicesFile(appData)).token).toBe(TOKEN);
    expect(said.map((notice) => notice.file)).toEqual(['devices.json']);
  });

  it('makes a short token again, and keeps the folders', async () => {
    const { appData, file } = await scratch();
    await writeFile(file, JSON.stringify({ version: 2, token: 'short', screenshotFolders: { '/a': '/s' } }));

    const { token } = await ensureDevicesFile(appData);
    expect(token).not.toBe('short');
    expect(isUsableDeviceToken(token)).toBe(true);
    expect(await onDisk(file)).toEqual({ version: 2, token, screenshotFolders: { '/a': '/s' } });
  });

  it('writes a new token alone, and a project’s folder beside every other', async () => {
    const { appData, file } = await scratch();
    await writeFile(file, JSON.stringify({ version: 2, token: TOKEN, screenshotFolders: { '/a': '/s' } }));

    await rememberScreenshotFolder(appData, '/b', '/t');
    const token = await renewDeviceToken(appData);

    expect(token).not.toBe(TOKEN);
    expect(await onDisk(file)).toEqual({ version: 2, token, screenshotFolders: { '/a': '/s', '/b': '/t' } });
    expect(await screenshotFolderOf(appData, '/b')).toBe('/t');
  });
});
