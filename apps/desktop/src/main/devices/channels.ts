import { join } from 'node:path';
import { combineDisposables, receiveLaunch, type Disposable, type PortHolder } from '@three-studio/core';
import { DEVICE_CHANNELS, DEVICE_EVENTS } from '@three-studio/host-api';
import { serveChannel, type AskingWindow, type BackendHost, type BackendRegistries, type ServedChannel } from '@three-studio/project';
import { DeviceServer } from './DeviceServer';

/*
 * The device server, as a feature of the app: its channels, and the one server
 * they answer with.
 */

const servers = new WeakMap<BackendHost, DeviceServer>();

/**
 * The process's device server, made at its first use and idle until something
 * asks it to serve: it listens on every interface, so it must never be
 * listening without someone knowing.
 *
 * What it says goes to every editor window alike: each one shows the server,
 * and any of them may be the one whose Console is open. It serves the project's
 * files, and stops with the project's last window: nothing else would close it
 * once the windows showing them have gone, a quit included, which closes them.
 *
 * @param listenHost The interface to listen on, for whoever asks first: every
 *   one in the app, loopback in a test, which then wakes no firewall.
 */
export function deviceServerOf(host: BackendHost, listenHost?: string): DeviceServer {
  const made = servers.get(host);
  if (made !== undefined) return made;
  const server = new DeviceServer({
    registries: host.registries,
    appData: host.appData,
    settings: host.settings,
    certificateFile: join(host.appData.folder, 'device-certificate.json'),
    templateRoots: host.playerRoots,
    ...(listenHost === undefined ? {} : { listenHost }),
    onChange: (status) => host.tell(DEVICE_EVENTS.changed, status),
    onLog: (logs) => host.tell(DEVICE_EVENTS.log, logs),
    trace: (line) => host.trace(`[devices] ${line}`),
  });
  servers.set(host, server);
  host.onProjectLeft(() => void server.stop());
  return server;
}

/**
 * Asks, in a native dialog, before another Three Studio is quit to free a port.
 *
 * In the main process, and asynchronous: the renderer cannot answer it for
 * itself, so a script calling the bridge gets this dialog and never a kill,
 * and the server goes on answering phones while it is open.
 */
function confirmQuit(window: AskingWindow, holder: PortHolder, port: number): Promise<boolean> {
  const program = holder.program === null ? '' : `: ${holder.program}`;
  return window.confirm({
    message: 'Quit the other Three Studio?',
    detail:
      `It holds port ${port} (process ${holder.pid}${program}). Quitting it closes its windows, ` +
      'and whatever it has not saved is lost.',
    action: 'Quit It',
  });
}

const CHANNELS: readonly ServedChannel[] = [
  serveChannel(DEVICE_CHANNELS.status, ({ host }) => deviceServerOf(host).status()),
  serveChannel(DEVICE_CHANNELS.start, ({ host }) => deviceServerOf(host).start()),
  serveChannel(DEVICE_CHANNELS.stop, ({ host }) => deviceServerOf(host).stop()),
  // Decoded by its channel, where it arrives: it is whatever the renderer sent,
  // and it becomes the files a phone downloads. Its documents are decoded here,
  // with the registries. See `receiveLaunch`.
  serveChannel(DEVICE_CHANNELS.launch, ({ host }, snapshot) =>
    deviceServerOf(host).launch(host.project(), receiveLaunch(host.registries, snapshot)),
  ),
  serveChannel(DEVICE_CHANNELS.reclaimPort, ({ host, window }) =>
    deviceServerOf(host).reclaimPort((holder, port) => confirmQuit(window, holder, port)),
  ),
  // It takes nothing, and the token is made here.
  serveChannel(DEVICE_CHANNELS.regenerateToken, ({ host }) => deviceServerOf(host).regenerateToken()),
  // The id goes into the trace and is matched against the link's: its channel
  // lets only what a device could have been given get that far.
  serveChannel(DEVICE_CHANNELS.restart, ({ host }, device) => deviceServerOf(host).restart(device)),
  serveChannel(DEVICE_CHANNELS.screenshot, ({ host, window }, device) =>
    deviceServerOf(host).screenshot(device, (defaultPath) =>
      window.savePath({ title: 'Save Screenshot', defaultPath, filter: { name: 'PNG Image', extensions: ['png'] } }),
    ),
  ),
  serveChannel(DEVICE_CHANNELS.revealScreenshot, ({ host }, path) => {
    if (!deviceServerOf(host).hasSaved(path)) throw new Error('That file was not saved by this session.');
    host.showInFileManager(path);
  }),
];

/** Registers the devices' channels. The main's own until the devices are a module: the server lives in the app. */
export function activateDevices(registries: BackendRegistries): Disposable {
  return combineDisposables(CHANNELS.map((channel) => registries.channels.register(channel)));
}
