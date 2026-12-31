import { mkdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { deviceLabel } from '@three-studio/devices/core';
import type { DeviceScreenshot } from '@three-studio/devices/host-api';
import { atomicWrite, type AppData } from '@three-studio/project';
import type { DeviceFrame, DeviceLink } from './deviceLink';
import { rememberScreenshotFolder, screenshotFolderOf } from './devicesFile';
import type { Launch } from './launch';

/*
 * A device's screenshot: asked of its page, awaited, and saved where the person
 * says, under a name and in a folder the dialog opens on.
 *
 * The bytes came from the network, so they are checked as a PNG by their
 * header alone and never decoded here. A decoder is the part of an image path
 * that untrusted bytes attack, and the main process has nothing to gain from
 * one: the file is written as it came, and Finder and Preview decode it later,
 * as they do any PNG downloaded from anywhere.
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Past any canvas a game is drawn into: the canvas is a GPU texture, which
 * WebGPU's default limits keep to 8 192 a side, and WebGL2's rarely pass this.
 */
const SIDE_LIMIT = 16_384;

/**
 * The width and height a PNG's header says, or `null` when the bytes do not
 * start as a PNG does: its signature, then its header chunk — always first,
 * always 13 bytes, named `IHDR` — and a size a canvas could have.
 */
export function readPngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const fits = (side: number): boolean => side >= 1 && side <= SIDE_LIMIT;
  return fits(width) && fits(height) ? { width, height } : null;
}

/** What one system or another refuses in a file name, and every control character. */
const FORBIDDEN = /[\p{Cc}/\\:*?"<>|]/gu;

/** Long enough for any scene a person names; short enough that the date still shows in Finder. */
const PART_LIMIT = 60;

/*
 * One part of a name, as a file may hold it. The scene's name is the
 * project's and the device's is read from a user agent, so either can hold
 * anything; a name starting with a dot would be a file Finder hides.
 */
function fileNamePart(text: string): string {
  const cleaned = text
    .replace(FORBIDDEN, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim();
  // Cut by code point, so that an emoji in a scene's name is never halved.
  const cut = Array.from(cleaned).slice(0, PART_LIMIT).join('').trim();
  return cut === '' ? 'Untitled' : cut;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * `Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png`: the scene, the
 * device, and the local time the person asked, written the way macOS names its
 * own screenshots so that a folder of both sorts by date. The dialog shows it
 * already filled in, and the person may change it.
 */
export function screenshotFileName({
  scene,
  device,
  at,
}: {
  scene: string;
  device: string;
  at: Date;
}): string {
  const date = [at.getFullYear(), at.getMonth() + 1, at.getDate()].map(twoDigits).join('-');
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(twoDigits).join('.');
  return `${fileNamePart(scene)} — ${fileNamePart(device)} — ${date} at ${time}.png`;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The folder a screenshot's Save dialog opens in: the one the project's last
 * screenshot went to, while it is still a folder; otherwise the project's own
 * `Screenshots/`, made now, so the dialog opens inside it — even when the
 * person then cancels. Nothing scans it: a scan reads `assets/` alone.
 */
export async function screenshotFolder(
  remembered: string | undefined,
  projectPath: string,
): Promise<string> {
  if (remembered !== undefined && (await isDirectory(remembered))) return remembered;
  const folder = join(projectPath, 'Screenshots');
  await mkdir(folder, { recursive: true });
  return folder;
}

/**
 * The path a screenshot is written to: the one the dialog gave, ending in
 * `.png`. macOS and Windows add the filter's extension themselves; a Linux
 * dialog may give the name back as typed.
 */
export function withPngExtension(path: string): string {
  return extname(path).toLowerCase() === '.png' ? path : `${path}.png`;
}

/**
 * Asks the person where to save a screenshot, the dialog opened on the path
 * given: the path chosen, or `null` when the person cancelled.
 */
export type ChooseScreenshotPath = (defaultPath: string) => Promise<string | null>;

/** The screenshots of the device server: those under way, and those this run saved. */
export class Screenshots {
  /** Those under way, by device: asked again meanwhile, a device gives the same one. */
  private readonly taking = new Map<string, Promise<DeviceScreenshot | null>>();
  /**
   * The files this run saved, and the whole of what makes *Show in Finder*
   * safe: the renderer may have a file it was just handed back shown, and
   * nothing beside it.
   */
  private readonly saved = new Set<string>();
  /** The last Save dialog in line: one at a time, whichever device its frame came from. */
  private dialogs: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly appData: AppData,
    private readonly trace: (line: string) => void,
  ) {}

  /**
   * Takes a device's next frame, asks the person where to save it, and saves
   * it there. Resolves what was written, or `null` when the person cancelled:
   * then nothing is written, and nothing remembered.
   *
   * The frame first, the dialog once it has arrived: asked the other way
   * round, the phone would be captured after the dialog closed, showing
   * whatever it showed by then. The name is taken as the person asks, which is
   * the moment it shows. Dialogs open one after the other, in the order the
   * frames arrive, each in the folder the one before it left remembered.
   */
  take(
    device: string,
    playing: () => Promise<{ link: DeviceLink; launch: Launch }>,
    choose: ChooseScreenshotPath,
  ): Promise<DeviceScreenshot | null> {
    const underWay = this.taking.get(device);
    if (underWay !== undefined) return underWay;
    const taken = this.ask(device, playing, choose).finally(() => {
      this.taking.delete(device);
    });
    this.taking.set(device, taken);
    return taken;
  }

  hasSaved(path: string): boolean {
    return this.saved.has(path);
  }

  private async ask(
    device: string,
    playing: () => Promise<{ link: DeviceLink; launch: Launch }>,
    choose: ChooseScreenshotPath,
  ): Promise<DeviceScreenshot | null> {
    const { link, launch } = await playing();
    const info = link.list().find((listed) => listed.id === device);
    if (info === undefined || !info.connected) throw new Error('That device is not connected.');
    // Its page draws the game it was launched on, or no frame comes: a page
    // still booting, failed, on the waiting page, or left on a launch before.
    if (info.state !== 'running' || info.launch !== launch.id) {
      throw new Error('That device is not running the game.');
    }
    const label = deviceLabel(info);
    const name = screenshotFileName({ scene: launch.sceneName, device: label, at: new Date() });
    const frame = await link.requestScreenshot(device);
    return this.inTurn(() => this.save(launch.projectPath, name, label, frame, choose));
  }

  /** Runs a step once the one before it is over, whatever became of that one. */
  private inTurn<T>(step: () => Promise<T>): Promise<T> {
    const turn = this.dialogs.then(step);
    this.dialogs = turn.catch(() => undefined);
    return turn;
  }

  /**
   * The Save dialog for a frame that has arrived, then the file.
   *
   * The folder is read from the file, which only this process writes it to,
   * rather than from the settings a running server holds: those are what it
   * serves under, and a screenshot's dialog may still be open after a stop.
   * The folder chosen is remembered for the project only when it changed, so
   * that a screenshot saved where the dialog opened writes the file once.
   */
  private async save(
    projectPath: string,
    name: string,
    label: string,
    frame: DeviceFrame,
    choose: ChooseScreenshotPath,
  ): Promise<DeviceScreenshot | null> {
    const remembered = await screenshotFolderOf(this.appData, projectPath);
    const folder = await screenshotFolder(remembered, projectPath);
    const chosen = await choose(join(folder, name));
    if (chosen === null) {
      this.trace(`screenshot from ${label} not saved: the dialog was cancelled`);
      return null;
    }
    const path = withPngExtension(chosen);
    await atomicWrite(path, frame.bytes);
    this.saved.add(path);
    if (dirname(path) !== remembered) await rememberScreenshotFolder(this.appData, projectPath, dirname(path));
    this.trace(`screenshot from ${label} saved as ${basename(path)}`);
    return { path, width: frame.width, height: frame.height, bytes: frame.bytes.length };
  }
}
