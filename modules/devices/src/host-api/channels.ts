import { checked, checks, fixedId, orNull } from '@three-studio/core';
import { isDeviceId } from '@three-studio/devices/core';
import { noArguments, nothing, oneArgument, type ContributedChannel, type ContributedEvent } from '@three-studio/host-api';
import { decodeLaunchSnapshotJson } from './launchSnapshot';
import { decodeDeviceLogs, decodeDeviceScreenshot, decodeDeviceServerStatus } from './status';

const text = checked(checks.string);

/** A device is named by the id its page made up, of the form the device protocol checks. */
const deviceId = checked({ expected: 'a device id', is: isDeviceId, standIn: '' });

/**
 * The device server: a phone on the same network runs what is on screen.
 *
 * Every channel but the screenshot's answers with the whole status, which is
 * small, so a window never has to piece one together. Nothing here lets the
 * renderer read a file or open a connection: it asks the main process to
 * serve, and what is served is decided there. A screenshot is written where
 * the person says, in a dialog the main process shows.
 */
export const DEVICE_CHANNELS = {
  status: { name: fixedId('channel', 'devices.status'), args: noArguments(), reply: decodeDeviceServerStatus },
  /** Listens, on the kept port or the next free one above it. */
  start: { name: fixedId('channel', 'devices.start'), args: noArguments(), reply: decodeDeviceServerStatus },
  /** Closes the server and every connection, and forgets the launch and every device, each told first. */
  stop: { name: fixedId('channel', 'devices.stop'), args: noArguments(), reply: decodeDeviceServerStatus },
  /**
   * Serves what is on screen: the snapshot Play would run, unsaved edits
   * included, and restarts every connected device on it. Starts the server
   * when it is stopped, once the launch is ready, so scripts that do not
   * compile refuse it and leave the server as it was.
   *
   * Resolves the status in which this launch is current, or `null` when a
   * newer launch — from any window — or a stop dropped it while it was
   * prepared. That is how a window knows whether the devices run its launch,
   * which a status of the moment cannot say.
   */
  launch: {
    name: fixedId('channel', 'devices.launch'),
    args: oneArgument(decodeLaunchSnapshotJson),
    reply: orNull(decodeDeviceServerStatus),
  },
  /**
   * Moves a server that slid back onto the kept port. When another Three
   * Studio holds it, the main process asks in a native dialog before quitting
   * it: no process id crosses the bridge, so a script calling this gets the
   * dialog, never a kill.
   */
  reclaimPort: { name: fixedId('channel', 'devices.reclaimPort'), args: noArguments(), reply: decodeDeviceServerStatus },
  /**
   * A new link: a new token, made and written in the main process. A running
   * server answers it at once, and no longer the old one — every link a device
   * saved stops working.
   */
  regenerateToken: { name: fixedId('channel', 'devices.regenerateToken'), args: noArguments(), reply: decodeDeviceServerStatus },
  /**
   * Restarts one device on the current launch, as Launch restarts them all —
   * without taking a new snapshot. Refused before anything is launched, and
   * for a device with no stream to be told on.
   */
  restart: { name: fixedId('channel', 'devices.restart'), args: oneArgument(deviceId), reply: decodeDeviceServerStatus },
  /**
   * Takes the next frame a device running the current launch draws, then asks
   * the person where to save it, in a native Save dialog, and saves it there.
   * Resolves what was written once it is, or `null` when the person cancelled
   * the dialog. Refused for a device that is not running the game, and when
   * no frame comes back in time.
   */
  screenshot: { name: fixedId('channel', 'devices.screenshot'), args: oneArgument(deviceId), reply: orNull(decodeDeviceScreenshot) },
  /** Shows a screenshot in the file manager: only one this session saved. */
  revealScreenshot: { name: fixedId('channel', 'devices.revealScreenshot'), args: oneArgument(text), reply: nothing },
} as const satisfies Record<string, ContributedChannel<readonly unknown[], unknown>>;

/** What the device server tells every editor window. */
export const DEVICE_EVENTS = {
  /** Every new status of the server, in order. */
  changed: { name: fixedId('channel', 'devices.changed'), decode: decodeDeviceServerStatus },
  /**
   * Each batch of lines a device's page logged, as it arrives, with the
   * device's name and browser. Every editor window hears every device.
   */
  log: { name: fixedId('channel', 'devices.log'), decode: decodeDeviceLogs },
} as const satisfies Record<string, ContributedEvent<unknown>>;
