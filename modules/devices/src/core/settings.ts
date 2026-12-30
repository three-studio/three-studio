import { fixedId, defineSetting, type Setting } from '@three-studio/core';

/*
 * The device server's settings: this person's, on this computer, in Three
 * Studio's `settings.json` — never in a project, since a phone's bookmark
 * names the port and has to survive opening another project. The token is no
 * setting: it is a secret the main process makes, kept in `devices.json`.
 */

/** The page they are shown on, in Three Studio Settings. */
export const DEVICES_CATEGORY = fixedId('settingsCategory', 'devices');

/** The port asked for first, unless someone chose another. */
export const DEFAULT_DEVICE_PORT = 7700;

/** A port a server can listen on. */
export function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

/**
 * Four decimal octets, written the way `os.networkInterfaces()` writes them —
 * the only addresses the server ever lists, so the only ones worth keeping.
 */
export function isDeviceAddress(value: string): boolean {
  const octets = value.split('.');
  return (
    octets.length === 4 &&
    octets.every((octet) => /^(?:0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255)
  );
}

/**
 * The port asked for first. When something else holds it, the server takes
 * the next free one for that run only, and the setting keeps this one, so a
 * bookmark works again as soon as the port is free.
 */
export const devicesPort = defineSetting({
  id: fixedId('setting', 'devices.port'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Connection',
  hint: 'Asked for first; a port in use slides to the next free one for that run.',
  field: { type: 'number', label: 'Port', default: DEFAULT_DEVICE_PORT, min: 1, max: 65535, step: 1 },
  problem: (port) => (isPort(port) ? null : 'must be a whole number from 1 to 65535'),
});

/**
 * Plain HTTP unless someone chose HTTPS. A setting rather than a literal in
 * any URL, so that every link, every QR code and the client follow it.
 */
export const devicesTransport = defineSetting({
  id: fixedId('setting', 'devices.transport'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Connection',
  hint: 'Phones get WebGPU only over HTTPS, and each one asks once to trust this computer’s certificate.',
  field: {
    type: 'enum',
    label: 'Protocol',
    default: 'http',
    options: [
      { value: 'http', label: 'HTTP' },
      { value: 'https', label: 'HTTPS' },
    ],
  },
});

/**
 * The IPv4 address the link is made of — what the QR code shows — or `''` to
 * let the server pick one.
 *
 * An address rather than an interface: Tailscale's address stays the same
 * from one connection to the next while its `utunN` interface changes. While
 * the address is not connected — another Wi-Fi, a lease that moved — the link
 * is chosen as if nobody had, which puts the Wi-Fi first anyway, and the
 * setting keeps the choice, so it applies again when the network comes back.
 */
export const devicesAddress = defineSetting({
  id: fixedId('setting', 'devices.address'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Connection',
  field: { type: 'string', label: 'Address', default: '' },
  problem: (address) => (address === '' || isDeviceAddress(address) ? null : 'must be an IPv4 address, or empty'),
});

/**
 * Whether every device relaunches by itself a second after each change made
 * in the editor. Off unless someone turns it on: a phone that restarts on
 * every edit is a surprise nobody asked for. The server does nothing with it:
 * what changed lives in the editor, so the editor is what relaunches.
 */
export const devicesLiveReload = defineSetting({
  id: fixedId('setting', 'devices.liveReload'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Launch',
  hint: 'Relaunch every device a second after each change.',
  field: { type: 'boolean', label: 'Live reload', default: false },
});

/*
 * The launch options: how this person looks at their phones today, not how
 * the game is made — an export never carries them.
 */

/**
 * Draw with WebGL2 even where WebGPU is offered. Laid over the project's
 * settings in the `build.json` a device fetches, so the player reads it as it
 * reads any export's, and every device restarts on it.
 */
export const devicesLaunchForceWebGL = defineSetting({
  id: fixedId('setting', 'devices.launch.forceWebGL'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Launch',
  hint: 'Every device restarts on it.',
  field: { type: 'boolean', label: 'Force WebGL2', default: false },
});

/**
 * The highest ratio a device draws at, or the project's own. A closed set of
 * the steps Project Settings offers, as strings: the schema has no number
 * field that offers only some values.
 */
export const devicesLaunchMaxPixelRatio = defineSetting({
  id: fixedId('setting', 'devices.launch.maxPixelRatio'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Launch',
  hint: 'Every device restarts on it.',
  field: {
    type: 'enum',
    label: 'Pixel ratio',
    default: 'project',
    options: [
      { value: 'project', label: 'Project’s' },
      { value: '1', label: '1×' },
      { value: '1.5', label: '1.5×' },
      { value: '2', label: '2×' },
      { value: '2.5', label: '2.5×' },
      { value: '3', label: '3×' },
    ],
  },
});

/** Each device draws its numbers in a corner. Sent down the stream: no restart. */
export const devicesLaunchStats = defineSetting({
  id: fixedId('setting', 'devices.launch.stats'),
  scope: 'application',
  category: DEVICES_CATEGORY,
  section: 'Launch',
  hint: 'Each device draws its numbers in a corner, without restarting.',
  field: { type: 'boolean', label: 'Stats on screen', default: false },
});

export const DEVICE_SETTINGS: readonly Setting<unknown>[] = [
  devicesPort,
  devicesTransport,
  devicesAddress,
  devicesLiveReload,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
];
