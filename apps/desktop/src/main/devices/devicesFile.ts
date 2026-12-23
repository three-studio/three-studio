import {
  createDeviceToken,
  decodeDevicesFile,
  isUsableDeviceToken,
  type DevicesFile,
} from '@three-studio/core';
import type { AppData, AppDataFile } from '@three-studio/project';

/*
 * `devices.json`, in the app's data directory: what the main process makes for
 * the devices and keeps between runs — the token, the screenshot folders.
 * What a person chooses (the port, the protocol, the launch options) is in
 * Three Studio's settings.
 *
 * A phone's bookmark names the token, so a format moving must not take it: a
 * file of another version, or one its decoder refuses, still gives its token
 * while it is usable, and is written again at this version with it, its
 * folders left — said once, as any file of the app's data not read is.
 */

/** 2 — the token and the screenshot folders alone; the settings moved to `settings.json`. */
export const DEVICES_FILE: AppDataFile<DevicesFile> = {
  name: 'devices.json',
  version: 2,
  decode: decodeDevicesFile,
  // No token rather than a new one: reading must not be what makes the link,
  // which a start writes (`ensureDevicesFile`).
  empty: () => ({ token: '', screenshotFolders: {} }),
  kept: (found) => {
    const { token } = found;
    return isUsableDeviceToken(token) ? { token, screenshotFolders: {} } : null;
  },
};

/**
 * What a server starts on: the file's, with a token made and written first
 * when it holds none worth keeping — a token made up for one run alone would
 * be a bookmark that dies with it.
 */
export async function ensureDevicesFile(appData: AppData): Promise<DevicesFile> {
  const found = await appData.read(DEVICES_FILE);
  if (isUsableDeviceToken(found.token)) return found;
  const made = { ...found, token: createDeviceToken() };
  await appData.write(DEVICES_FILE, made);
  return made;
}

/** A new token, written: every link a device saved stops working. */
export async function renewDeviceToken(appData: AppData): Promise<string> {
  const token = createDeviceToken();
  await appData.write(DEVICES_FILE, { ...(await appData.read(DEVICES_FILE)), token });
  return token;
}

/** The folder a project's last screenshot was saved in, or `undefined`. */
export async function screenshotFolderOf(appData: AppData, projectPath: string): Promise<string | undefined> {
  return (await appData.read(DEVICES_FILE)).screenshotFolders[projectPath];
}

/** Remembers where a project's screenshot was saved, every other project's folder kept. */
export async function rememberScreenshotFolder(appData: AppData, projectPath: string, folder: string): Promise<void> {
  const found = await appData.read(DEVICES_FILE);
  await appData.write(DEVICES_FILE, { ...found, screenshotFolders: { ...found.screenshotFolders, [projectPath]: folder } });
}
