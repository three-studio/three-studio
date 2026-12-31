import { RecordReader, checked, checks, createId, recordDecoder, type DecodePath, type Decoded } from '@three-studio/core';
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

/**
 * What the main process keeps of the devices between runs, in `devices.json`:
 * what it makes, never what a person chooses — those are settings
 * (the core part's `settings.ts`).
 *
 * Per machine, never in the project: the token is a secret, and a phone's
 * bookmark names it.
 */
export interface DevicesFile {
  /** The first segment of every URL the server answers. See `createDeviceToken`. */
  readonly token: string;
  /**
   * A project's path → the folder its last screenshot was saved in, where the
   * next one's Save dialog opens. By path, since a project has no id — its
   * recent entry is kept by path for the same reason — and here rather than in
   * the project, since a folder on this computer means nothing on another.
   */
  readonly screenshotFolders: Readonly<Record<string, string>>;
}

/**
 * A new secret for the device URLs.
 *
 * The server listens on every interface, so anyone on the same network can
 * reach it, and the token is all that keeps them out of the project's files:
 * 22 characters of a 62-letter alphabet, about 131 bits — far beyond guessing
 * at the rate a phone or a script can ask. Letters and digits only, so it sits
 * in a URL path and a QR code with nothing to escape.
 */
export function createDeviceToken(): string {
  return createId(22);
}

/**
 * Whether a token is long enough to keep, and can be written in a URL as it is.
 *
 * Any token in base64url's alphabet, not only one `createId` could have made:
 * what matters is that it sits in a path segment with nothing to escape. Any
 * token shorter than the factory's is replaced, and written back: a file
 * truncated, or edited down to something memorable, is a link anyone on the
 * network can guess.
 */
export function isUsableDeviceToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{22,}$/.test(value);
}

const decodeScreenshotFolders = recordDecoder(checks.string, checked(checks.string));

/** `devices.json`'s content, its version taken out. A token too short to keep is the main's to replace. */
export function decodeDevicesFile(value: unknown, path: DecodePath = []): Decoded<DevicesFile> {
  const file = new RecordReader(value, path);
  return file.done({
    token: file.read('token', checks.string),
    screenshotFolders: file.decode('screenshotFolders', decodeScreenshotFolders) ?? {},
  });
}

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
