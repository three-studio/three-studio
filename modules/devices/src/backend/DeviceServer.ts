import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Setting, SettingId, SettingsValues } from '@three-studio/core';
import {
  devicesAddress,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
  devicesPort,
  devicesTransport,
} from '@three-studio/devices/core';
import type {
  DeviceLogs,
  DeviceScreenshot,
  DeviceServerState,
  DeviceServerStatus,
  PortHolder,
} from '@three-studio/devices/host-api';
import {
  findPlayer,
  findPrebuilt,
  type AppData,
  type BackendHost,
  type GameSource,
  type Prebuilt,
  type Project,
} from '@three-studio/project';
import { isFromOutside, isOwnHost, listAddresses, plainAddress, serverNames, type ListedAddress } from './addresses';
import { ensureDeviceCertificate, type ServerCertificate } from './certificateFile';
import { DeviceLink } from './deviceLink';
import { ensureDevicesFile, renewDeviceToken } from './devicesFile';
import { createLaunch, type Launch } from './launch';
import { describeRendererOptions } from './launchOptions';
import { closeServer, listenFrom, tryListen, type Answering, type Listened, type ListenOptions } from './listening';
import { describeHolder, portHolderOf, takePortBack, type ConfirmQuit } from './portHolder';
import { Refusals } from './refusals';
import { createDeviceHandler } from './routes';
import { Screenshots, type ChooseScreenshotPath } from './screenshots';
import { chosenAddress, serverStatus, type ServerView } from './serverStatus';

export interface DeviceServerOptions {
  /** The app's data, where `devices.json` keeps the token and the screenshot folders. */
  appData: AppData;
  /**
   * Three Studio's settings, where the port, the protocol, the address and
   * the launch options are: read at a start, and followed while running.
   */
  settings: BackendHost['settings'];
  /** `device-certificate.json`, beside it: the certificate HTTPS is served under, and its key. */
  certificateFile: string;
  /** Where to look for the prebuilt player, as the exporter looks, and for the device client beside it. */
  templateRoots: readonly string[];
  /** The device client, the module's own unless a test looks for one nobody built. */
  client?: Prebuilt;
  /**
   * The interface to listen on. Unset in the app, which listens on every one:
   * a phone has to reach it, and the token and the `Host` check are what keep
   * it to the people meant. Tests pass `127.0.0.1`, so that running them never
   * raises a firewall's prompt.
   */
  listenHost?: string;
  /** Every new status, in the order they happened. */
  onChange?: ((status: DeviceServerStatus) => void) | undefined;
  /** A device's lines, as they arrive: for every editor window's Console. */
  onLog?: (logs: DeviceLogs) => void;
  trace?: ((line: string) => void) | undefined;
}

/** The device client, which the server adds to every page it serves: apart from the player's folder, which an export copies. */
export const DEVICE_CLIENT: Prebuilt = {
  packaged: 'device-client',
  workspace: join('modules', 'devices', 'dist'),
  marker: 'client.js',
  askedFrom: import.meta.url,
  missing: 'The device client has not been built. Run `npm run build --workspace @three-studio/devices`.',
};

/** The settings the server serves under: a change to one of them is heard; to any other, not. */
const SERVED: readonly Setting<unknown>[] = [
  devicesPort,
  devicesTransport,
  devicesAddress,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
];

/** A running server: a move to another port keeps its handler, so that it answers exactly as before. */
interface Listening extends Listened, Answering {
  /**
   * What it serves under — the port asked for, the transport, the address its
   * link is made of, the launch options —, as last heard: the transport is the
   * one it listens with until a switch has succeeded.
   */
  settings: SettingsValues;
  /** The first segment of every URL it answers. */
  token: string;
  /** The link with each device, for as long as this server runs: a stop forgets them all. */
  link: DeviceLink;
}

/**
 * The server a phone loads the game from. One per process.
 *
 * It starts only when asked — a launch, or the command — and holds what it
 * serves in memory: the current launch, read from the editor's snapshot and
 * the project's files. Free of `electron`, so it runs in a test as it runs in
 * the app.
 */
export class DeviceServer {
  private state: DeviceServerState = 'stopped';
  private error: string | undefined;
  private listening: Listening | null = null;
  /**
   * A start under way, which a second start waits for rather than repeating —
   * or a change of transport, which listens anew too. Whatever else changes
   * the server waits for either.
   */
  private starting: Promise<void> | null = null;
  /** Who holds the kept port, while the server runs on another. */
  private holder: PortHolder | null = null;
  private current: Launch | null = null;
  /** Counts launches and stops, so a launch can tell it was overtaken while it was prepared. */
  private ticket = 0;
  /** What took the last ticket, for the trace of a launch it dropped. */
  private overtakenBy: 'launch' | 'stop' = 'stop';
  private reached = false;
  private addresses: ListedAddress[] = [];
  private changes: Promise<void> = Promise.resolve();
  private readonly refusals: Refusals;
  private readonly screenshots: Screenshots;

  constructor(private readonly options: DeviceServerOptions) {
    // For the process's life, as the server is: the settings are its own.
    options.settings.onChange((ids) => this.settingsChanged(ids));
    const trace = (line: string): void => this.trace(line);
    this.refusals = new Refusals(() => this.emit(), trace);
    this.screenshots = new Screenshots(options.appData, trace);
  }

  /** What the server is doing now. The addresses are read again: a network can change at any time. */
  status(): Promise<DeviceServerStatus> {
    return this.statusOf(this.view());
  }

  /**
   * Listens, on the kept port or one of the nine above it.
   *
   * A busy port slides for this run only, and the setting keeps the one it asked
   * for, so a phone's bookmark works again as soon as that port is free. A
   * failure — no player built, no port left — is the `error` state, not a
   * throw: it is a state the editor shows.
   */
  async start(): Promise<DeviceServerStatus> {
    if (this.listening === null) {
      this.starting ??= this.listen().finally(() => {
        this.starting = null;
      });
      await this.starting;
    }
    return this.status();
  }

  /**
   * Closes the server, every connection with it, and forgets the launch and
   * every device.
   *
   * Each device is told first, on its stream, so that its page can say the
   * editor stopped rather than that the network failed — a quit may cut that
   * short, and the page then keeps trying as it would on any lost network. The
   * connections too: a phone holds a keep-alive connection open, and `close`
   * alone would wait for it — and keep the port — until it timed out. A server
   * started again serves the waiting page until the next launch.
   */
  async stop(): Promise<DeviceServerStatus> {
    // A launch still being prepared is dropped, as a newer one would drop it.
    this.ticket += 1;
    this.overtakenBy = 'stop';
    if (this.starting !== null) await this.starting;
    const { listening, current, state } = this;
    this.listening = null;
    this.holder = null;
    this.current = null;
    this.state = 'stopped';
    this.error = undefined;
    this.refusals.forget();
    if (listening !== null) {
      listening.link.stop();
      await closeServer(listening.server);
      this.trace('stopped');
    }
    if (listening !== null || current !== null || state !== 'stopped') this.emit();
    return this.status();
  }

  /**
   * Makes a launch from the editor's snapshot, then serves it, and restarts
   * every connected device on it.
   *
   * Prepared before the server starts, so that scripts that do not compile
   * refuse the launch and leave the server as it was — and tell no device. A
   * newer launch, or a stop, made while this one was prepared drops it: what
   * devices run is always the last thing asked for.
   *
   * Resolves the status in which this launch is current — its `launch.id` is
   * this launch's — or `null` when it was dropped. A status of the moment
   * would name no launch after a stop, or the newer one: a window that keeps
   * the launch it made, to know whether the devices still run its scene,
   * would take another window's for its own.
   */
  async launch(project: Pick<Project, 'path' | 'gameContents'>, source: GameSource): Promise<DeviceServerStatus | null> {
    const ticket = (this.ticket += 1);
    this.overtakenBy = 'launch';
    const prepared = await createLaunch(project, source);
    if (ticket !== this.ticket) return this.dropped();
    await this.start();
    if (ticket !== this.ticket) return this.dropped();
    const listening = this.listening;
    if (listening === null) throw new Error(this.error ?? 'The device server did not start.');
    this.current = prepared;
    this.trace(`launched "${prepared.sceneName}"`);
    const told = listening.link.launch(prepared.id);
    this.trace(`launch told to ${told} ${told === 1 ? 'device' : 'devices'}`);
    this.emit();
    return this.status();
  }

  private dropped(): null {
    this.trace(
      this.overtakenBy === 'stop'
        ? 'launch dropped: the server stopped'
        : 'launch dropped for a newer one',
    );
    return null;
  }

  /**
   * Restarts one device on the current launch, without a new snapshot: what
   * the device ran is what it runs again.
   */
  async restart(device: string): Promise<DeviceServerStatus> {
    if (this.starting !== null) await this.starting;
    const { listening, current } = this;
    if (listening === null || current === null) throw new Error('Nothing has been launched yet.');
    if (!listening.link.restart(device, current.id)) {
      throw new Error('That device is not connected.');
    }
    this.trace(`${device} restarted`);
    return this.status();
  }

  /** Takes a device's next frame and saves it where the person says; `null` when they cancelled. */
  screenshot(device: string, choose: ChooseScreenshotPath): Promise<DeviceScreenshot | null> {
    return this.screenshots.take(device, () => this.playing(), choose);
  }

  /** Whether that file is a screenshot this run saved, which it may then show. */
  hasSaved(path: string): boolean {
    return this.screenshots.hasSaved(path);
  }

  /** The current launch and the devices on it, once a start under way is over. */
  private async playing(): Promise<{ link: DeviceLink; launch: Launch }> {
    if (this.starting !== null) await this.starting;
    const { listening, current } = this;
    if (listening === null) throw new Error('The device server is not running.');
    if (current === null) throw new Error('Nothing has been launched yet.');
    return { link: listening.link, launch: current };
  }

  private async listen(): Promise<void> {
    this.state = 'starting';
    this.error = undefined;
    this.emit();
    try {
      const settings = await this.options.settings.values();
      const { token } = await ensureDevicesFile(this.options.appData);
      const templateDir = await findPlayer(this.options.templateRoots);
      // Refused like a missing player: every page served carries the client,
      // and a page without it is a phone the editor can never restart.
      const clientDir = await findPrebuilt(this.options.templateRoots, this.options.client ?? DEVICE_CLIENT);
      // Before listening: a certificate that cannot be made is a start that
      // failed, never a server on a port no browser can use.
      const certificate =
        settings.get(devicesTransport) === 'https' ? await this.certificateFor(settings) : null;
      const link = new DeviceLink({
        currentLaunch: () => this.current?.id ?? null,
        clientOptions: () => ({
          stats: (this.listening?.settings ?? settings).get(devicesLaunchStats),
        }),
        onChange: () => this.emit(),
        onLog: this.options.onLog,
        trace: this.options.trace,
      });
      const handler = createDeviceHandler({
        token: () => this.listening?.token ?? token,
        templateDir,
        clientDir,
        launch: () => this.current,
        launchOptions: () => this.listening?.settings ?? settings,
        link,
        transport: () => (this.listening?.settings ?? settings).get(devicesTransport),
        isOwnHost: (host) => this.isOwnHost(host),
        onRequest: (remote) => this.noteRequest(remote),
        trace: this.options.trace,
      });
      this.refusals.forget();
      const kept = settings.get(devicesPort);
      let listened: Listened;
      try {
        listened = await listenFrom(kept, this.listenOptions({ handler, certificate }));
      } catch (cause) {
        link.stop();
        throw cause;
      }
      const { server, port } = listened;
      this.listening = { server, port, settings, token, handler, link, certificate };
      this.state = 'running';
      this.trace(port === kept ? `started on port ${port}` : `started on port ${port}: ${kept} is in use`);
      if (certificate !== null) this.trace('serving https');
    } catch (cause) {
      this.state = 'error';
      this.error = cause instanceof Error ? cause.message : String(cause);
      this.trace(`could not start: ${this.error}`);
    }
    this.emit();
    await this.findHolder();
  }

  /**
   * The certificate a start under HTTPS answers with: the one kept, unless it
   * leaves out a name this computer is now reached by.
   *
   * The names are read now, for this start. A network joined while running is
   * not in the certificate until the next one: a phone there sees one more
   * warning, about the name, which it can accept like the other.
   */
  private async certificateFor(settings: SettingsValues): Promise<ServerCertificate> {
    this.addresses = listAddresses(networkInterfaces());
    const names = serverNames(this.addresses, hostname(), chosenAddress(settings));
    let certificate: ServerCertificate;
    try {
      certificate = await ensureDeviceCertificate(this.options.certificateFile, names);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Could not make the HTTPS certificate: ${reason}`);
    }
    this.trace(
      certificate.kept
        ? `certificate kept (${certificate.names.length} names)`
        : `certificate made for ${certificate.names.join(', ')}` +
            (certificate.renewed ? ', replacing the previous one' : ''),
    );
    return certificate;
  }

  /**
   * Follows a change to the settings: moves a running server onto a port
   * newly chosen — or the next free one above it, as a start would — or under
   * another transport. Awaited by the change, so that the window that made it
   * reads a status that has followed it.
   *
   * An address moves nothing: the server listens on every interface already,
   * and the address only decides which link is shown first.
   *
   * A launch option takes effect the way it reaches a page: one the renderer
   * reads restarts every connected device on the current launch, which then
   * fetches a `build.json` that says it; stats on screen go down every stream,
   * and nothing restarts. While stopped, or before the first launch, nothing
   * moves: the next start, or the next page, reads the settings.
   */
  private async settingsChanged(ids: ReadonlySet<SettingId>): Promise<void> {
    if (!SERVED.some((setting) => ids.has(setting.id))) return;
    if (this.starting !== null) await this.starting;
    const settings = await this.options.settings.values();
    const running = this.listening;
    if (running !== null) {
      const before = running.settings;
      if (settings.get(devicesTransport) !== before.get(devicesTransport)) {
        const switching = this.switchTransport(running, settings);
        this.starting = switching.then(
          () => undefined,
          () => undefined,
        );
        try {
          await switching;
        } finally {
          this.starting = null;
        }
      }
      const listening = this.listening;
      const port = settings.get(devicesPort);
      if (listening !== null) {
        if (port === before.get(devicesPort)) {
          this.listening = { ...listening, settings };
        } else if (port === listening.port) {
          // Already there, after a slide: the port asked for is now the one held.
          this.listening = { ...listening, settings };
          this.holder = null;
        } else {
          await this.moveTo(port, { slide: true, settings });
        }
      }
      this.launchOptionsChanged(before, settings);
    }
    this.emit();
  }

  /** What a change of launch options does to the devices of a running server. */
  private launchOptionsChanged(before: SettingsValues, after: SettingsValues): void {
    const link = this.listening?.link;
    if (link === undefined) return;
    const renderer = describeRendererOptions(before, after);
    if (renderer !== null) {
      // The same launch again, as ↻ sends it: no snapshot, no compile, no
      // scan — and the Console keeps the devices' lines, which a new launch
      // would take away.
      const current = this.current;
      if (current === null) {
        this.trace(`launch options: ${renderer} — for the next launch`);
      } else {
        const told = link.launch(current.id);
        const verb = told === 1 ? 'restarts' : 'restart';
        this.trace(`launch options: ${renderer} — ${count(told)} ${verb}`);
      }
    }
    if (before.get(devicesLaunchStats) !== after.get(devicesLaunchStats)) {
      const told = link.sendOptions();
      const shown = after.get(devicesLaunchStats) ? 'on' : 'off';
      this.trace(`launch options: stats ${shown} screen — sent to ${count(told)}`);
    }
  }

  /**
   * Listens again on the port it listens on, under the other transport, and
   * takes every page connected along.
   *
   * The certificate comes first, so that one that cannot be made reaches the
   * caller with the server as it was. Each page is told to
   * reopen under the new scheme just before its stream ends — the old
   * server's connections all go with it, as a move's do — and it reaches the
   * new server a moment later. The state stays `running` throughout: for the
   * button and for every window, a switch is not a stop. A port taken in that
   * moment slides, as at a start.
   */
  private async switchTransport(listening: Listening, settings: SettingsValues): Promise<void> {
    const transport = settings.get(devicesTransport);
    const certificate = transport === 'https' ? await this.certificateFor(settings) : null;
    listening.link.reopen(transport);
    await closeServer(listening.server);
    this.refusals.forget();
    let moved: Listened;
    try {
      moved = await listenFrom(listening.port, this.listenOptions({ handler: listening.handler, certificate }));
    } catch (cause) {
      // Nowhere left to listen: what a start that failed leaves.
      listening.link.stop();
      this.listening = null;
      this.state = 'error';
      this.error = cause instanceof Error ? cause.message : String(cause);
      this.trace(`could not listen again: ${this.error}`);
      this.emit();
      throw cause;
    }
    this.listening = { ...listening, ...moved, settings, certificate };
    this.trace(
      moved.port === listening.port
        ? `serving ${transport}`
        : `serving ${transport} on port ${moved.port}: ${listening.port} is in use`,
    );
    this.emit();
    await this.findHolder();
  }

  /**
   * Makes a new link: a new token, written alone. A running server answers it
   * at once, and refuses the old one from the next request on — which is the
   * point, since this is how a link that leaked is taken back: every link a
   * device saved stops working.
   *
   * The streams opened with the old token are ended too, and their devices
   * forgotten: a stream outlives the check its request passed, and would
   * otherwise go on hearing every launch. Their pages then find the link gone.
   */
  async regenerateToken(): Promise<DeviceServerStatus> {
    // A start in flight reads the file: let it, then replace what it read.
    if (this.starting !== null) await this.starting;
    const token = await renewDeviceToken(this.options.appData);
    const listening = this.listening;
    if (listening !== null) {
      this.listening = { ...listening, token };
      this.trace('new token');
      listening.link.closeOpenedWithout(token);
    }
    this.emit();
    return this.status();
  }

  /**
   * Moves a server that slid back onto the port the settings keep, asking the
   * Three Studio that holds it to quit once `confirm` says so: see
   * `takePortBack`.
   */
  async reclaimPort(confirm: ConfirmQuit): Promise<DeviceServerStatus> {
    if (this.starting !== null) await this.starting;
    const listening = this.listening;
    const kept = listening?.settings.get(devicesPort);
    if (listening !== null && kept !== undefined && listening.port !== kept) {
      await takePortBack(kept, {
        confirm,
        // A server stopped meanwhile wants no port any more.
        move: async () => this.listening === null || (await this.moveTo(kept)),
        found: (holder) => {
          this.holder = holder;
          this.emit();
        },
        trace: (line) => this.trace(line),
      });
    }
    return this.status();
  }

  /**
   * Listens anew on a port with the same handler, then closes the old server,
   * so that a device's next request finds the same launch on the new port.
   * `false` when the port is held, unless sliding was asked for.
   */
  private async moveTo(
    target: number,
    { slide = false, settings }: { slide?: boolean; settings?: SettingsValues } = {},
  ): Promise<boolean> {
    const listening = this.listening;
    if (listening === null) return false;
    const moved = await (slide ? listenFrom : tryListen)(target, this.listenOptions(listening));
    if (moved === null) return false;
    this.listening = { ...listening, ...moved, settings: settings ?? listening.settings };
    await closeServer(listening.server);
    this.trace(`moved to port ${moved.port}`);
    this.holder = null;
    this.emit();
    await this.findHolder();
    return true;
  }

  private listenOptions({ handler, certificate }: Answering): ListenOptions {
    return {
      handler,
      certificate,
      host: this.options.listenHost,
      onRefused: (address, code) => this.refusals.refused(address, code),
      trace: (line) => this.trace(line),
    };
  }

  /** After a slide, who holds the kept port: what the editor names, and may offer to quit. */
  private async findHolder(): Promise<void> {
    const listening = this.listening;
    if (listening === null) return;
    const kept = listening.settings.get(devicesPort);
    if (listening.port === kept) return;
    const holder = await portHolderOf(kept);
    if (this.listening !== listening) return;
    this.holder = holder;
    if (holder !== null) {
      this.trace(`port ${kept} is held by ${describeHolder(holder)}`);
      this.emit();
    }
  }

  /**
   * Whether a request's `Host` names this machine. The addresses are read
   * again before saying no: a new Wi-Fi or a new lease changes them under a
   * running server, and a phone on the new network would be refused.
   */
  private isOwnHost(host: string | undefined): boolean {
    if (isOwnHost(host, this.addresses, hostname())) return true;
    this.addresses = listAddresses(networkInterfaces());
    return isOwnHost(host, this.addresses, hostname());
  }

  private noteRequest(remote: string | undefined): void {
    if (remote !== undefined) this.refusals.accepted(plainAddress(remote));
    if (this.reached || !isFromOutside(remote, this.addresses)) return;
    // This machine's address on a network it has just joined is not outside.
    this.addresses = listAddresses(networkInterfaces());
    if (!isFromOutside(remote, this.addresses)) return;
    this.reached = true;
    this.trace(`reached from ${plainAddress(remote ?? '')}`);
    this.emit();
  }

  private view(): ServerView {
    return {
      state: this.state,
      error: this.error,
      listening: this.listening,
      holder: this.holder,
      launch: this.current,
      reached: this.reached,
      devices: this.listening?.link.list() ?? [],
      refusedBy: this.refusals.list(),
    };
  }

  private async statusOf(view: ServerView): Promise<DeviceServerStatus> {
    this.addresses = listAddresses(networkInterfaces());
    const settings = view.listening?.settings ?? (await this.options.settings.values());
    return serverStatus(view, settings, this.addresses);
  }

  /**
   * Hands the status as it is now to `onChange`, after every one before it.
   *
   * What changed is read at once; only the settings of a server that is not
   * running are read from Three Studio's, in turn. Two changes in a row therefore arrive
   * in order and each as it was, rather than both as the last.
   */
  private emit(): void {
    const onChange = this.options.onChange;
    if (onChange === undefined) return;
    const view = this.view();
    this.changes = this.changes
      .then(async () => onChange(await this.statusOf(view)))
      .catch((cause: unknown) => this.trace(`status not sent: ${String(cause)}`));
  }

  private trace(line: string): void {
    this.options.trace?.(line);
  }
}

/** `1 device`, `2 devices`. */
function count(devices: number): string {
  return `${devices} ${devices === 1 ? 'device' : 'devices'}`;
}
