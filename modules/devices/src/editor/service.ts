import { fixedId } from '@three-studio/core';
import { deviceLabel } from '@three-studio/devices/core';
import {
  DEVICE_CHANNELS,
  DEVICE_EVENTS,
  type DeviceInfo,
  type DeviceLogs,
  type DeviceServerStatus,
  type LaunchSnapshot,
  type PortHolder,
} from '@three-studio/devices/host-api';
import { defineWindowService, type EditorServices, type LogLine, type ReadonlyStore } from '@three-studio/editor';
import { callHost, listenHost, type StudioBridge } from '@three-studio/host-api';
import { createStore } from 'zustand';

/**
 * The device server, as this window last heard of it.
 *
 * Held here rather than asked for: the server lives in the main process, one
 * per app, and any window — or a project's script — can start or stop it. The
 * main process sends every change to every editor window, so this is the one
 * copy the toolbar, the status bar and the commands read.
 */
export interface DevicesState {
  /** `null` until the first reading arrives. */
  readonly status: DeviceServerStatus | null;
  /**
   * Whether this window's device popover is open. Here rather than in the
   * button, so that the launch toast's *Show QR Code* can open it too.
   */
  readonly popoverOpen: boolean;
  /**
   * The last launch this window made that became current: its id, and the
   * snapshot it sent. Whether the devices still run this window's scene is
   * the server's current launch being this one — a launch from another
   * window replaces it there, never here. `null` until this window launches.
   */
  readonly ownLaunch: OwnLaunch | null;
  /**
   * Why live reload stopped relaunching: the refusal of its last relaunch, or
   * `null`. Mostly scripts that do not compile — files, which no change in
   * the editor fixes — so a retry on every pause would be refused every time.
   * A launch from this window that succeeds clears it, and so does turning
   * live reload on again.
   */
  readonly liveReloadRefused: string | null;
  /**
   * How many reloads nobody asked for each device had, by id, as this window
   * last read them; `null` before its first reading. What a reload adds to
   * the Console is told from it.
   */
  readonly notedReloads: Readonly<Record<string, number>> | null;
  /**
   * The devices this window is taking a screenshot of, from the moment it
   * asks until the file is written or the dialog cancelled: their camera
   * waits meanwhile.
   */
  readonly capturing: readonly string[];
}

/** A launch this window made, and what it sent. */
export interface OwnLaunch {
  readonly id: string;
  readonly snapshot: LaunchSnapshot;
}

/** The device server as this window follows it, and what this window did with it. */
export interface DevicesService {
  readonly store: ReadonlyStore<DevicesState>;
  /**
   * Follows the server: every change, one reading to start from, and every
   * line a device logs. Returns what ends all three. The server is the app's,
   * not this window's: another window, or a project's script, may start or stop
   * it at any moment.
   */
  start(): () => void;
  /**
   * Reads the server again. Its addresses are read anew on every status, and
   * nothing else announces that this computer joined another Wi-Fi while the
   * server ran.
   */
  refresh(): Promise<void>;
  /**
   * A launch this window sent, as the server answered it: kept with the
   * snapshot it sent once it is current — which lifts a pause of live reload,
   * since a launch got through —, and the devices' lines of the launches
   * before it out of the Console, before the caller says what happened.
   */
  launched(status: DeviceServerStatus, snapshot: LaunchSnapshot): void;
  /** Holds live reload with the refusal of its last relaunch, or lifts the hold with `null`. */
  refuseLiveReload(refusal: string | null): void;
  setCapturing(device: string, on: boolean): void;
  showPopover(): void;
  setPopoverOpen(open: boolean): void;
}

function createDevicesService(host: StudioBridge, log: EditorServices['console']): DevicesService {
  const store = createStore<DevicesState>()(() => ({
    status: null,
    popoverOpen: false,
    ownLaunch: null,
    liveReloadRefused: null,
    notedReloads: null,
    capturing: [],
  }));
  const { getState: get, setState: set } = store;

  /** How many changes this window has heard, so a reading can tell one arrived while it was on its way. */
  let heard = 0;
  /** The launch whose devices' lines the Console holds: the last one noted. */
  let notedLaunch: string | null = null;

  /**
   * Takes every device's lines out of the Console when a new launch becomes
   * current — by hand or by live reload, from this window or another. The
   * editor's own lines stay.
   *
   * Every relaunch makes every phone log its first lines again, and two phones
   * interleave, so nothing folds: a minute of retouching with live reload on
   * would fill the Console with the same start-up lines, and push the editor's
   * own out. ↻ and a change of transport keep the launch, and its lines. A
   * status with no launch — the server stopped — changes nothing: the lines of
   * the last run are still worth reading.
   *
   * Called with every status this window hears, and with what its own launch
   * resolved, so that the lines go before that launch's own Console entry
   * lands, whichever arrives first.
   */
  const noteLaunch = (status: DeviceServerStatus): void => {
    const id = status.launch?.id ?? null;
    if (id === null || id === notedLaunch) return;
    notedLaunch = id;
    log.clearSourced();
  };

  /**
   * Says in the Console, once, each reload nobody asked for: a page its browser
   * ended in the foreground and loaded again — on a phone, most likely for the
   * memory it used. The row says it for as long as the device is listed; the
   * Console says when.
   *
   * Through `console.warn`, so the line is this window's own: each launch takes
   * the devices' lines out of the Console, and this one, about a device rather
   * than from it, stays. The first status a window reads is only remembered: a
   * reload that happened before the window opened is the row's to show, and a
   * line about it now would say it happened now.
   */
  const noteReloads = (status: DeviceServerStatus): void => {
    const before = get().notedReloads;
    const counts: Record<string, number> = {};
    for (const device of status.devices) counts[device.id] = device.reloads;
    set({ notedReloads: counts });
    if (before === null) return;
    for (const device of status.devices) {
      // A device listed anew counts from nothing.
      if (device.reloads <= (before[device.id] ?? 0)) continue;
      console.warn(
        `${deviceLabel(device)}: the page ended without warning and was reloaded — ` +
          'it most likely ran out of memory.',
      );
    }
  };

  const hear = (status: DeviceServerStatus): void => {
    set({ status });
    noteLaunch(status);
    noteReloads(status);
  };

  /**
   * Asks for the status, and keeps the answer only if no change arrived while
   * it was on its way: a change sent meanwhile is newer, and the reading would
   * put the window back in the past — a server shown stopped that has just
   * started.
   */
  const read = async (): Promise<void> => {
    const before = heard;
    try {
      const status = await callHost(host, DEVICE_CHANNELS.status);
      if (heard === before) hear(status);
    } catch {
      // Nothing to show without one; the next change will say.
    }
  };

  return {
    store,

    start: () => {
      const unsubscribe = listenHost(host, DEVICE_EVENTS.changed, (status) => {
        heard += 1;
        hear(status);
      });
      const unsubscribeLogs = listenHost(host, DEVICE_EVENTS.log, (logs) => appendDeviceLogs(log, logs));
      void read();
      return () => {
        unsubscribe();
        unsubscribeLogs();
      };
    },

    refresh: read,

    launched: (status, snapshot) => {
      if (status.launch !== null) {
        set({ ownLaunch: { id: status.launch.id, snapshot }, liveReloadRefused: null });
      }
      noteLaunch(status);
    },

    refuseLiveReload: (refusal) => set({ liveReloadRefused: refusal }),

    setCapturing: (device, on) => {
      const others = get().capturing.filter((id) => id !== device);
      set({ capturing: on ? [...others, device] : others });
    },

    showPopover: () => set({ popoverOpen: true }),
    setPopoverOpen: (open) => set({ popoverOpen: open }),
  };
}

/** The device server as each window follows it. */
export const devices = defineWindowService({
  id: fixedId('windowService', 'devices'),
  create: ({ host, console: log }) => createDevicesService(host, log),
});

/**
 * A device's batch of lines, into the Console under the device's label, with
 * one warning when lines were lost on the way.
 *
 * Straight into the Console service, never through `console.*`: the editor's
 * own capture would take the lines in again as this window's, the smoke
 * harness counts every `console.error` of the window as the editor failing,
 * and the window's devtools would show a phone's lines as its own.
 */
function appendDeviceLogs(log: EditorServices['console'], logs: DeviceLogs): void {
  const lines: LogLine[] = [...logs.lines];
  // After the batch's own lines: what a page loses is mostly what it logged
  // last, once its queue was full.
  if (logs.dropped > 0) lines.push({ level: 'warn', text: droppedText(logs.dropped), count: 1 });
  log.appendMany({ id: logs.device, label: deviceLabel(logs) }, lines);
}

function droppedText(dropped: number): string {
  const lost =
    dropped === 1 ? '1 line from this device was' : `${dropped} lines from this device were`;
  return `${lost} dropped before reaching the editor: it logged more than the link carries.`;
}

/**
 * What live reload is doing in this window, its setting `on` or not:
 * - `off`: the setting is off;
 * - `idle`: on, with the server stopped or nothing launched;
 * - `elsewhere`: on, while the devices run another window's launch — each
 *   window holds one scene, and the phones follow the window that launched;
 * - `paused`: on, held by a refusal;
 * - `on`: relaunching a second after each change.
 */
export type LiveReloadState = 'off' | 'idle' | 'elsewhere' | 'paused' | 'on';

export function liveReloadState(
  on: boolean,
  status: DeviceServerStatus | null,
  ownLaunch: Pick<OwnLaunch, 'id'> | null,
  refused: string | null,
): LiveReloadState {
  if (!on) return 'off';
  if (status?.state !== 'running' || status.launch === null) return 'idle';
  if (ownLaunch === null || ownLaunch.id !== status.launch.id) return 'elsewhere';
  return refused === null ? 'on' : 'paused';
}

/**
 * Whether a device can be asked for a screenshot: connected, and its page
 * running the game the server launched last — the one page with a frame of
 * it to give. One rule, for a row's camera and for the command.
 */
export function canCapture(device: DeviceInfo, status: DeviceServerStatus | null): boolean {
  return (
    status?.state === 'running' &&
    status.launch !== null &&
    device.connected &&
    device.state === 'running' &&
    device.launch === status.launch.id
  );
}

/** Running on another port than the one the settings keep, because something held that one. */
export function hasSlid(status: DeviceServerStatus | null): status is DeviceServerStatus {
  return status?.state === 'running' && status.port !== status.requestedPort;
}

/** A holder as a sentence names it: the toast and the popover say it the same way. */
export function holderName(holder: PortHolder | null): string {
  if (holder === null) return 'another program';
  if (holder.sameApp) return `another Three Studio (process ${holder.pid})`;
  const program = holder.program === null ? 'a program' : holder.program.split(/[\\/]/).at(-1);
  return `${program} (process ${holder.pid})`;
}

/**
 * The link a phone opens: the selected one while the server runs — unless it
 * is this computer's own, which no phone can open.
 */
export function deviceLink(status: DeviceServerStatus | null): string | null {
  if (status?.state !== 'running') return null;
  const selected = status.urls.find((url) => url.url === status.selectedUrl);
  return selected === undefined || selected.address === 'localhost' ? null : selected.url;
}

/** The link this computer opens, over `localhost`, while the server runs. */
export function localDeviceUrl(status: DeviceServerStatus | null): string | null {
  if (status?.state !== 'running') return null;
  return status.urls.find((url) => url.address === 'localhost')?.url ?? null;
}
