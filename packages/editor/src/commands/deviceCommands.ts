import {
  type CoreRegistries,
  type DeviceInfo,
  deviceLabel,
  devicesAddress,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
  devicesLiveReload,
  devicesPort,
  devicesTransport,
  type DeviceServerStatus,
  type DeviceTransport,
  encodeLaunchSnapshot,
  fixedId,
  formatBytes,
  type LaunchSnapshot,
  renderingMaxPixelRatio,
  type Setting,
} from '@three-studio/core';
import { showInFileManagerLabel } from '../platform';
import type { LogLevel } from '../services/console';
import { DEVICE_CHANNELS, callHost, type Platform } from '@three-studio/host-api';
import type { ToastInput } from '@three-studio/ui';
import type { EditorServices } from '../services/services';
import { canCapture, deviceLink, devices, hasSlid, holderName, localDeviceUrl } from '../services/devices';
import { defineCommand, type Command } from './command';
import { ipcErrorMessage } from './ipcError';
import { readPlayInputs } from '../viewport/PlaySession';

/*
 * Running what is on screen on a phone: the device server, from the palette.
 *
 * Every link goes to the Console as well as to a toast. A toast goes after a
 * few seconds, and a link is something a person types on a phone, a word at a
 * time; the Console keeps it, in rows that can be selected and copied.
 */

/** Said by a launch that had no device to restart: what makes a phone one. */
const NO_DEVICE = 'Open the link on a phone: it restarts on every launch.';

/** The same, under HTTPS, where a phone has a warning to get past first. */
const NO_DEVICE_HTTPS =
  'Open the link on a phone and accept its certificate once: it restarts on every launch.';

const NO_NETWORK = 'No network address — only this computer can reach it.';

function isRunning(status: DeviceServerStatus | null): boolean {
  return status?.state === 'running';
}

/** The server as this window last heard of it. */
function statusOf(services: EditorServices): DeviceServerStatus | null {
  return devices.of(services).store.getState().status;
}

/** What a person types to see what holds a port, the system's own way. */
function holderCommand(platform: Platform, port: number): string {
  return platform === 'win32'
    ? `netstat -ano | findstr :${port}`
    : `lsof -nP -iTCP:${port} -sTCP:LISTEN`;
}

/** What is wrong with where devices are served, worst first; empty when nothing is. */
function warningsOf(status: DeviceServerStatus): string[] {
  const warnings: string[] = [];
  if (hasSlid(status)) {
    warnings.push(
      `Port ${status.requestedPort} is held by ${holderName(status.portHolder)}, ` +
        `so devices are served on ${status.port}.`,
    );
  }
  if (!status.urls.some((url) => url.address !== 'localhost')) warnings.push(NO_NETWORK);
  return warnings;
}

/** Every link with what it is on, in a column that lines up. */
function urlLines(status: DeviceServerStatus): string[] {
  const width = Math.max(0, ...status.urls.map((url) => url.label.length));
  return status.urls.map((url) => `  ${url.label.padEnd(width)}  ${url.url}`);
}

/**
 * Where devices are served, as a toast: the link to type, or what is wrong.
 *
 * A warning stays until it is dismissed, since its point is to be read, and
 * opens its details, where the links are. A slid port held by another Three
 * Studio carries the one action that fixes it — which the palette offers as
 * well, as *Take Back Port*, so the toast is never the only way to it. A link
 * a phone can open carries its code, which the button's chevron shows too.
 * `notes` go after the links: what a launch did with the devices.
 */
function servedToast(
  services: EditorServices,
  status: DeviceServerStatus,
  title: string,
  notes: readonly string[],
  reclaim: () => void,
): ToastInput {
  const warnings = warningsOf(status);
  const quit = hasSlid(status) && status.portHolder?.sameApp === true;
  return {
    kind: warnings.length > 0 ? 'warning' : 'success',
    title,
    description: warnings[0] ?? status.selectedUrl ?? undefined,
    progress: undefined,
    details: [
      ...warnings.slice(1),
      ...(warnings.length > 1 ? [''] : []),
      ...urlLines(status),
      ...(notes.length > 0 ? ['', ...notes] : []),
    ].join('\n'),
    detailsOpen: warnings.length > 0,
    actions: [
      ...(quit ? [{ label: 'Quit the Other Three Studio', primary: true, onClick: reclaim }] : []),
      ...(deviceLink(status) === null
        ? []
        : [{ label: 'Show QR Code', primary: !quit, onClick: () => devices.of(services).showPopover() }]),
    ],
  };
}

/**
 * Says where devices are served — in the toast given, or a new one — and in
 * the Console, where it stays: the links, and for a port held by a program
 * this editor will not quit, the command that names it.
 */
function showServed(
  services: EditorServices,
  status: DeviceServerStatus,
  title: string,
  notes: readonly string[],
  toastId?: string,
): void {
  let id = toastId;
  const toast = servedToast(services, status, title, notes, () => void takeBackPort(services, id));
  if (id === undefined) id = services.notifications.push(toast);
  else services.notifications.update(id, toast);

  const warnings = warningsOf(status);
  const lines = [`${title}.`, ...warnings, ...urlLines(status), ...notes];
  if (hasSlid(status) && status.portHolder?.sameApp !== true) {
    lines.push(`To see what holds port ${status.requestedPort}: ${holderCommand(services.host.platform, status.requestedPort)}`);
  }
  const level: LogLevel = warnings.length > 0 ? 'warn' : 'log';
  services.console.append(level, lines.join('\n'));
}

/** A refusal from the main process: its first line in the toast, the whole of it behind the details and in the Console. */
function showFailure(services: EditorServices, title: string, cause: unknown, toastId?: string): void {
  const message = ipcErrorMessage(cause);
  const toast: ToastInput = {
    kind: 'error',
    title,
    description: message.split('\n')[0],
    progress: undefined,
    details: message,
    detailsOpen: false,
    actions: [],
  };
  if (toastId === undefined) services.notifications.push(toast);
  else services.notifications.update(toastId, toast);
  services.console.append('error', `${title}: ${message}`);
}

/** The devices a launch reached: those with a stream, every one of which it told to restart. */
function connectedDevices(status: DeviceServerStatus): DeviceInfo[] {
  return status.devices.filter((device) => device.connected);
}

/** `Launched “Level 1” on 2 devices`, or without a count when no device was there to restart. */
function launchedTitle(status: DeviceServerStatus, verb = 'Launched'): string {
  const name = `“${status.launch?.sceneName ?? 'Scene'}”`;
  const count = connectedDevices(status).length;
  if (count === 0) return `${verb} ${name}`;
  return `${verb} ${name} on ${count} ${count === 1 ? 'device' : 'devices'}`;
}

/**
 * What a launch did with the devices: the ones it restarted, by name and
 * address — two phones of one kind are told apart by where they are — or,
 * with none, how a phone becomes one.
 */
function launchedNotes(status: DeviceServerStatus): string[] {
  const devices = connectedDevices(status);
  if (devices.length === 0) return [status.transport === 'https' ? NO_DEVICE_HTTPS : NO_DEVICE];
  const names = devices.map((device) => `${deviceLabel(device)} (${device.address})`);
  return [`Restarting ${names.join(', ')}.`];
}

/**
 * What a launch sends: while the editor plays, what Play started from — never
 * a world the running game has mutated, nor an edit made since; otherwise what
 * Play would run now.
 */
export function launchSnapshot(services: Pick<EditorServices, 'play' | 'documents' | 'project' | 'assets'>): LaunchSnapshot {
  return services.play.running() ?? readPlayInputs(services);
}

/**
 * The one call that launches, by hand or for live reload. The snapshot crosses
 * the bridge encoded, its documents as text; what the window keeps is the
 * snapshot itself, which live reload compares the next one with. A launch that
 * became current is this window's, kept with the snapshot it sent, and lifts a
 * pause of live reload: a launch got through. The devices' lines of the
 * launches before it leave the Console here, before the caller says what
 * happened. `null` — a newer launch, from any window, or a stop dropped it
 * while it was prepared — leaves everything as it was.
 */
async function sendLaunch(
  registries: CoreRegistries,
  services: EditorServices,
  snapshot: LaunchSnapshot,
): Promise<DeviceServerStatus | null> {
  const status = await callHost(services.host, DEVICE_CHANNELS.launch, encodeLaunchSnapshot(registries, snapshot));
  if (status !== null) devices.of(services).launched(status, snapshot);
  return status;
}

/**
 * Serves what is on screen to devices: what Play would run, unsaved edits
 * included, with nothing saved.
 *
 * One toast for the whole of it, as an export has: the launch takes a compile
 * and a scan, and the running message becomes the result.
 */
export async function launchProject(registries: CoreRegistries, services: EditorServices): Promise<void> {
  const id = services.notifications.push({ kind: 'progress', title: 'Launching on devices…', progress: null });
  try {
    // As Play waits for them: a launch read before they land has no prefab and no material.
    await services.assets.listing;
    const status = await sendLaunch(registries, services, launchSnapshot(services));
    if (status === null) {
      // Dropped: the newer launch reports for itself, and a stop was asked
      // for. Nothing of this one happened, so nothing is said of it.
      services.notifications.dismiss(id);
      return;
    }
    showServed(services, status, launchedTitle(status), launchedNotes(status), id);
  } catch (cause) {
    showFailure(services, 'Could not launch on devices', cause, id);
  }
}

/**
 * Relaunches what is on screen, for live reload — a second after each change,
 * so quietly: no toast, and one Console line, which folds into the one before
 * it when nothing came between them. Not a command: its argument is
 * the snapshot live reload read, and only live reload dispatches it. Never
 * rejects.
 *
 * A refusal is said once, then holds live reload until a launch from this
 * window succeeds. What refuses a launch is mostly scripts that do not
 * compile: files, which no change in the editor fixes, so a relaunch on every
 * pause would be refused — and a toast raised — every time.
 */
export async function relaunchOnDevices(
  registries: CoreRegistries,
  services: EditorServices,
  snapshot: LaunchSnapshot,
): Promise<void> {
  let status: DeviceServerStatus | null;
  try {
    status = await sendLaunch(registries, services, snapshot);
  } catch (cause) {
    const message = ipcErrorMessage(cause);
    devices.of(services).refuseLiveReload(message);
    services.notifications.push({
      kind: 'error',
      title: 'Live reload paused',
      description: message.split('\n')[0],
      progress: undefined,
      details: message,
      detailsOpen: false,
      actions: [{ label: 'Launch', primary: true, onClick: () => void launchProject(registries, services) }],
    });
    services.console.append('error', `Live reload paused — the launch was refused: ${message}`);
    return;
  }
  if (status !== null) services.console.append('log', launchedTitle(status, 'Relaunched'));
}

/**
 * Restarts one device on the current launch: ↻ on its row. Not a command:
 * its argument is a row's, and only a row can dispatch it. Says nothing
 * when it works — the row already shows the device starting.
 */
export async function restartDevice(services: EditorServices, id: string): Promise<void> {
  try {
    await callHost(services.host, DEVICE_CHANNELS.restart, id);
  } catch (cause) {
    showFailure(services, 'Could not restart the device', cause);
  }
}

/**
 * Takes a screenshot on one device: the camera on its row, and each device
 * *Take Screenshots on Devices* reaches. Not a command: its argument
 * is a row's.
 *
 * One toast for the whole of it, as a launch has: the frame comes first, then
 * the Save dialog, and the toast waits for both before it becomes the result.
 * A cancelled dialog leaves nothing to say, so the toast goes. The path goes
 * to the Console too, where it can be copied after the toast has gone.
 */
export async function captureDevice(services: EditorServices, id: string): Promise<void> {
  const known = statusOf(services)?.devices.find((device) => device.id === id);
  const label = known === undefined ? 'the device' : deviceLabel(known);
  const toastId = services.notifications.push({
    kind: 'progress',
    title: `Screenshot from ${label}`,
    description: 'Waiting for its frame, then for where to save it…',
    progress: null,
  });
  devices.of(services).setCapturing(id, true);
  try {
    const shot = await callHost(services.host, DEVICE_CHANNELS.screenshot, id);
    if (shot === null) {
      services.notifications.dismiss(toastId);
      return;
    }
    const size = `${shot.width}×${shot.height}`;
    services.notifications.update(toastId, {
      kind: 'success',
      title: 'Screenshot saved',
      description: `${size} · ${formatBytes(shot.bytes)}`,
      progress: undefined,
      details: shot.path,
      detailsOpen: false,
      actions: [
        {
          label: showInFileManagerLabel(services.host.platform),
          primary: true,
          onClick: () => {
            callHost(services.host, DEVICE_CHANNELS.revealScreenshot, shot.path).catch((cause: unknown) =>
              showFailure(services, 'Could not show the screenshot', cause),
            );
          },
        },
      ],
    });
    services.console.append('log', `Screenshot from ${label}, ${size}: ${shot.path}`);
  } catch (cause) {
    showFailure(services, `No screenshot from ${label}`, cause, toastId);
  } finally {
    devices.of(services).setCapturing(id, false);
  }
}

/**
 * Takes a screenshot on every device that can give one, all at once: their
 * frames are taken at the same moment, and their Save dialogs open one after
 * the other. A device this window is already taking one of is not asked again.
 */
export async function captureFrames(services: EditorServices): Promise<void> {
  const { status, capturing } = devices.of(services).store.getState();
  const ready = (status?.devices ?? []).filter(
    (device) => canCapture(device, status) && !capturing.includes(device.id),
  );
  await Promise.all(ready.map((device) => captureDevice(services, device.id)));
}

export async function stopServer(services: EditorServices): Promise<void> {
  try {
    await callHost(services.host, DEVICE_CHANNELS.stop);
    services.notifications.push({ kind: 'info', title: 'Device server stopped' });
    services.console.append('log', 'Device server stopped.');
  } catch (cause) {
    showFailure(services, 'Could not stop the device server', cause);
  }
}

/**
 * Why a port cannot be the device server's, or `null`.
 *
 * From 1024: below that, Linux asks for administrator rights to listen, and a
 * server that cannot start on the port it was given is a failure found later
 * than now. A file edited by hand may still name one.
 */
function portProblem(value: string): string | null {
  const text = value.trim();
  const port = Number(text);
  return /^\d+$/.test(text) && port >= 1024 && port <= 65535
    ? null
    : 'A port is a whole number from 1024 to 65535.';
}

/**
 * Writes one of Three Studio's settings, then reads the status that has
 * followed it: the main process answers once the server has moved. The value
 * is decoded there, by its setting, as a page's would be.
 */
async function writeDeviceSetting(
  services: Pick<EditorServices, 'settings' | 'host'>,
  setting: Setting<unknown>,
  value: unknown,
): Promise<DeviceServerStatus> {
  await services.settings.setApplication({ [setting.id]: value });
  return callHost(services.host, DEVICE_CHANNELS.status);
}

/**
 * Chooses the port a phone's link names. Kept for every project and every run;
 * a running server moves onto it at once.
 */
export async function chooseDevicePort(services: EditorServices): Promise<void> {
  let current: DeviceServerStatus;
  try {
    current = statusOf(services) ?? (await callHost(services.host, DEVICE_CHANNELS.status));
  } catch (cause) {
    showFailure(services, 'Could not read the device server', cause);
    return;
  }
  const answer = await services.dialogs.askForText({
    title: 'Device Server Port',
    label: 'Port',
    defaultValue: String(current.requestedPort),
    confirmLabel: 'Save',
    validate: portProblem,
  });
  if (answer === null) return;

  try {
    const status = await writeDeviceSetting(services, devicesPort, Number(answer.trim()));
    if (isRunning(status)) {
      showServed(services, status, `Devices are served on port ${status.port}`, []);
    } else {
      services.notifications.push({
        kind: 'info',
        title: `The device server will listen on port ${status.requestedPort}`,
      });
    }
  } catch (cause) {
    showFailure(services, 'Could not change the port', cause);
  }
}

/**
 * Moves a server that slid back onto the port its links name.
 *
 * The main process asks before it quits another Three Studio, and does
 * nothing more when the answer is no — nor does this. From the launch's toast,
 * that toast becomes the launch's success at the kept port.
 */
export async function takeBackPort(services: EditorServices, toastId?: string): Promise<void> {
  const kept = statusOf(services)?.requestedPort;
  try {
    const status = await callHost(services.host, DEVICE_CHANNELS.reclaimPort);
    // Declined, or the server went meanwhile: nothing moved, nothing to say.
    if (!isRunning(status) || status.port !== status.requestedPort) return;
    if (status.launch === null) {
      showServed(services, status, `Devices are served on port ${status.port}`, [], toastId);
    } else {
      showServed(services, status, launchedTitle(status), launchedNotes(status), toastId);
    }
  } catch (cause) {
    const title = kept === undefined ? 'Could not take back the port' : `Could not take back port ${kept}`;
    showFailure(services, title, cause, toastId);
  }
}

/** Puts the link a phone opens on the clipboard: for a message, a note, a phone the code cannot reach. */
export async function copyLink(services: EditorServices): Promise<void> {
  const link = deviceLink(statusOf(services));
  if (link === null) return;
  try {
    await navigator.clipboard.writeText(link);
    services.notifications.push({ kind: 'info', title: 'Device link copied', description: link });
  } catch (cause) {
    // Chromium refuses a window that does not have the focus.
    showFailure(services, 'Could not copy the device link', cause);
  }
}

/**
 * Opens the page in this computer's browser, over `localhost`: a browser
 * treats `localhost` as a secure context, which a network address is not. The
 * window's own handler hands the link to the system. Under HTTPS the link
 * follows, and that browser asks once to accept the certificate, as a phone
 * does.
 */
export function openPage(services: EditorServices): void {
  const url = localDeviceUrl(statusOf(services));
  if (url !== null) window.open(url, '_blank', 'noopener');
}

/**
 * Replaces the link with a new one, once the person agrees: the way to take
 * back a link that leaked — a screenshot of the code is enough.
 */
export async function makeNewLink(services: EditorServices): Promise<void> {
  const confirmed = await services.dialogs.askToConfirm({
    title: 'Make a new device link?',
    message:
      'The current link stops working at once. Every device that saved it — a bookmark, ' +
      'a home-screen icon — needs the new one.',
    confirmLabel: 'Make New Link',
    destructive: true,
  });
  if (!confirmed) return;

  try {
    const status = await callHost(services.host, DEVICE_CHANNELS.regenerateToken);
    if (!isRunning(status)) {
      services.notifications.push({
        kind: 'info',
        title: 'New device link',
        description: 'It takes effect when the server starts.',
      });
      return;
    }
    const link = deviceLink(status) ?? localDeviceUrl(status);
    services.notifications.push({
      kind: 'info',
      title: 'New device link',
      description: link ?? undefined,
    });
    services.console.append('log', ['New device link.', ...urlLines(status)].join('\n'));
  } catch (cause) {
    showFailure(services, 'Could not make a new device link', cause);
  }
}

/**
 * Picks the address the link is made of; `null` gives the choice back to the
 * server. Not a command: its argument is a value the address picker
 * produced, and only the picker can dispatch it.
 */
export async function chooseDeviceAddress(services: EditorServices, address: string | null): Promise<void> {
  try {
    // `''` is the setting's "the server's choice".
    await writeDeviceSetting(services, devicesAddress, address ?? '');
  } catch (cause) {
    showFailure(services, 'Could not change the address', cause);
  }
}

/** What a toast calls a transport. */
const TRANSPORT_NAMES: Readonly<Record<DeviceTransport, string>> = { http: 'HTTP', https: 'HTTPS' };

/**
 * Picks the protocol devices are served over. Not a command: its
 * argument is a value the protocol picker produced, and only the picker can
 * dispatch it.
 *
 * A running server listens again at once, and every page connected follows
 * it by itself. A page that was not connected holds a link in the old scheme,
 * which the port no longer speaks: it needs the new code. The new links go to
 * the Console, as every link does.
 */
export async function chooseDeviceTransport(services: EditorServices, transport: DeviceTransport): Promise<void> {
  const name = TRANSPORT_NAMES[transport];
  let status: DeviceServerStatus;
  try {
    status = await writeDeviceSetting(services, devicesTransport, transport);
  } catch (cause) {
    showFailure(services, 'Could not change the protocol', cause);
    return;
  }
  if (!isRunning(status)) {
    services.notifications.push({
      kind: 'info',
      title: `Devices will be served over ${name}`,
      description: 'It takes effect when the server starts.',
    });
    return;
  }
  services.notifications.push({
    kind: 'info',
    title: `Serving devices over ${name}`,
    description:
      transport === 'https'
        ? 'Connected devices reopen the page by themselves, and each one asks once to accept ' +
          'the certificate. Any other device needs the new code.'
        : 'Connected devices reopen the page by themselves.',
  });
  services.console.append('log', [`Serving devices over ${name}.`, ...urlLines(status)].join('\n'));
}

/**
 * Turns live reload on or off, for every window: a setting of Three Studio's,
 * per machine. Not a command: its argument is the checkbox's value; the
 * palette has `toggleLiveReload`.
 *
 * Turning it on lifts a pause: someone who turns it on again means it to run.
 */
export async function setLiveReload(services: EditorServices, on: boolean): Promise<void> {
  try {
    await services.settings.setApplication({ [devicesLiveReload.id]: on });
  } catch (cause) {
    showFailure(services, 'Could not change live reload', cause);
    return;
  }
  if (on) devices.of(services).refuseLiveReload(null);
  services.notifications.push(
    on
      ? {
          kind: 'info',
          title: 'Live reload on',
          description:
            'Devices relaunch a second after each change, from the window that launched them.',
        }
      : { kind: 'info', title: 'Live reload off' },
  );
}

/** The launch options, each a setting of Three Studio's. */
export type LaunchOption = typeof devicesLaunchForceWebGL | typeof devicesLaunchMaxPixelRatio | typeof devicesLaunchStats;

/** What a toast calls the option changed, as it is now. */
function launchOptionTitle(services: Pick<EditorServices, 'project' | 'settings'>, option: LaunchOption, value: unknown): string {
  if (option === devicesLaunchForceWebGL) return value === true ? 'WebGL2 forced on devices' : 'WebGL2 no longer forced';
  if (option === devicesLaunchMaxPixelRatio) {
    if (value !== 'project') return `Pixel ratio on devices: ${String(value)}×`;
    const own = services.project.store.getState().project === null ? null : services.settings.get(renderingMaxPixelRatio);
    return `Pixel ratio on devices: the project’s${own === null ? '' : ` (${own}×)`}`;
  }
  return value === true ? 'Stats shown on devices' : 'Stats hidden on devices';
}

/**
 * Changes what every device is launched with — one option at a time, the
 * others kept as the settings have them. Not a command: its argument
 * is a value a checkbox or the pixel-ratio picker produced; the palette has
 * the two toggles.
 *
 * An option the renderer reads restarts every connected device on the current
 * launch at once, in the main process; stats on screen reach each page with
 * no restart. The toast says which, and how many devices it touched.
 */
export async function setLaunchOption(services: EditorServices, option: LaunchOption, value: unknown): Promise<void> {
  let status: DeviceServerStatus;
  try {
    status = await writeDeviceSetting(services, option, value);
  } catch (cause) {
    showFailure(services, 'Could not change the launch options', cause);
    return;
  }
  const title = launchOptionTitle(services, option, value);
  let description: string | undefined;
  if (!isRunning(status) || status.launch === null) {
    description = 'It takes effect at the next launch.';
  } else if (option !== devicesLaunchStats) {
    const count = connectedDevices(status).length;
    description =
      count === 0
        ? 'Devices that open the link use it.'
        : `${count} ${count === 1 ? 'device restarts' : 'devices restart'} on it.`;
  } else if (value === true) {
    description = 'Each device draws its numbers in a corner, without restarting.';
  }
  services.notifications.push({ kind: 'info', title, description });
}

/*
 * The device server's gestures. Choosing the port asks for its value itself,
 * as creating a scene asks for a name, so it is a gesture like the others.
 */
export const launchOnDevices = defineCommand({
  id: fixedId('command', 'launchOnDevices'),
  label: () => 'Launch on Devices',
  // What is launched is the open project's: the main process refuses
  // without one, and saying so here greys the entry instead.
  can: (ctx) => ctx.services.project.store.getState().summary !== null,
  run: (ctx) => launchProject(ctx.registries, ctx.services),
});

export const stopDeviceServer = defineCommand({
  id: fixedId('command', 'stopDeviceServer'),
  label: () => 'Stop Device Server',
  can: (ctx) => {
    const state = statusOf(ctx.services)?.state;
    return state === 'running' || state === 'starting';
  },
  run: (ctx) => stopServer(ctx.services),
});

export const deviceServerPort = defineCommand({
  id: fixedId('command', 'deviceServerPort'),
  label: () => 'Device Server Port…',
  // The port is kept per machine, not per project, so it can be chosen
  // whether or not the server runs.
  can: () => true,
  run: (ctx) => chooseDevicePort(ctx.services),
});

export const reclaimDevicePort = defineCommand({
  id: fixedId('command', 'reclaimDevicePort'),
  label: (ctx) => `Take Back Port ${statusOf(ctx.services)?.requestedPort ?? ''}`.trim(),
  can: (ctx) => hasSlid(statusOf(ctx.services)),
  run: (ctx) => takeBackPort(ctx.services),
});

export const copyDeviceLink = defineCommand({
  id: fixedId('command', 'copyDeviceLink'),
  label: () => 'Copy Device Link',
  can: (ctx) => deviceLink(statusOf(ctx.services)) !== null,
  run: (ctx) => copyLink(ctx.services),
});

export const openDevicePage = defineCommand({
  id: fixedId('command', 'openDevicePage'),
  label: () => 'Open Device Page in Browser',
  can: (ctx) => localDeviceUrl(statusOf(ctx.services)) !== null,
  run: (ctx) => openPage(ctx.services),
});

export const newDeviceLink = defineCommand({
  id: fixedId('command', 'newDeviceLink'),
  label: () => 'New Device Link…',
  // The token is kept per machine, as the port is: a new one can be made
  // whether or not the server runs.
  can: () => true,
  run: (ctx) => makeNewLink(ctx.services),
});

export const toggleLiveReload = defineCommand({
  id: fixedId('command', 'toggleLiveReload'),
  // Names the action, as Hide and Show do.
  label: (ctx) =>
    ctx.services.settings.get(devicesLiveReload) ? 'Turn Off Live Reload on Devices' : 'Turn On Live Reload on Devices',
  can: () => true,
  run: (ctx) => setLiveReload(ctx.services, !ctx.services.settings.get(devicesLiveReload)),
});

export const toggleDeviceStats = defineCommand({
  id: fixedId('command', 'toggleDeviceStats'),
  label: (ctx) => (ctx.services.settings.get(devicesLaunchStats) ? 'Hide Stats on Devices' : 'Show Stats on Devices'),
  can: () => true,
  run: (ctx) => setLaunchOption(ctx.services, devicesLaunchStats, !ctx.services.settings.get(devicesLaunchStats)),
});

export const captureDevices = defineCommand({
  id: fixedId('command', 'captureDevices'),
  label: () => 'Take Screenshots on Devices',
  // A frame is a running device's, which only the server can name.
  can: (ctx) => {
    const status = statusOf(ctx.services);
    return status !== null && status.devices.some((device) => canCapture(device, status));
  },
  run: (ctx) => captureFrames(ctx.services),
});

export const toggleForceWebGL = defineCommand({
  id: fixedId('command', 'toggleForceWebGL'),
  label: (ctx) =>
    ctx.services.settings.get(devicesLaunchForceWebGL) ? 'Stop Forcing WebGL2 on Devices' : 'Force WebGL2 on Devices',
  can: () => true,
  run: (ctx) =>
    setLaunchOption(ctx.services, devicesLaunchForceWebGL, !ctx.services.settings.get(devicesLaunchForceWebGL)),
});

export const DEVICE_COMMANDS: readonly Command[] = [
  launchOnDevices,
  stopDeviceServer,
  deviceServerPort,
  reclaimDevicePort,
  copyDeviceLink,
  openDevicePage,
  newDeviceLink,
  toggleLiveReload,
  toggleDeviceStats,
  captureDevices,
  toggleForceWebGL,
];
