import {
  RecordReader,
  checks,
  listDecoder,
  listOf,
  nullable,
  oneOf,
  orNull,
  type DecodePath,
  type Decoded,
} from '@three-studio/core';
import {
  DEVICE_TRANSPORTS,
  type DeviceBackend,
  type DeviceLogLine,
  type DeviceState,
  type DeviceStats,
  type DeviceTransport,
} from '@three-studio/devices/core';

/*
 * --------------------------------------------------------------- the status
 */

/** One way to reach the server, as a person picks it: an address, what it is, and the link. */
export interface DeviceUrl {
  /** An IPv4 address the server listens on, or `localhost`. */
  address: string;
  /** The interface it is on, `Tailscale`, or `This computer` for `localhost`. */
  label: string;
  /** The page a device opens, token included. */
  url: string;
}

export type DeviceServerState = 'stopped' | 'starting' | 'running' | 'error';

/** The process holding the port the settings ask for, as the system describes it. */
export interface PortHolder {
  pid: number;
  /** Its executable, or `null` when the system will not say. */
  program: string | null;
  /**
   * It runs this very executable: another Three Studio, which the editor may
   * offer to quit. Any other holder is only ever named.
   */
  sameApp: boolean;
}

/** The certificate a server running over HTTPS answers with, as the editor shows it. */
export interface DeviceCertificateStatus {
  /** SHA-256, `AB:CD:…`: what a person compares with what the phone shows before accepting. */
  fingerprint: string;
  /** This start replaced a certificate that phones may have accepted: they ask again. */
  renewed: boolean;
  /** Addresses whose browser refused the certificate, with no request answered since. */
  refusedBy: string[];
}

/**
 * The device server, as the editor shows it. Sent whole on every change: it is
 * small, and a window that missed one change needs nothing but the next.
 */
export interface DeviceServerStatus {
  state: DeviceServerState;
  /** Why it could not start, in the `error` state. */
  error?: string;
  /** The running server's; the settings' otherwise. */
  transport: DeviceTransport;
  /** The port listened on while running; the settings' otherwise. */
  port: number;
  /** The settings' port: the one asked for first, which `port` differs from after a slide. */
  requestedPort: number;
  /** Who holds `requestedPort` after a slide, when the system says. */
  portHolder: PortHolder | null;
  /** Every link to the server, the likeliest first. Empty unless running. */
  urls: DeviceUrl[];
  /** The link to show first, or `null` when there is none. */
  selectedUrl: string | null;
  /** What a device runs; `null` before the first launch, and after a stop. */
  launch: { id: string; at: number; sceneName: string } | null;
  /**
   * Whether a request has ever come from another machine. Until one has, a
   * phone that cannot load the page is likely held off by a firewall, which
   * refuses without a word.
   */
  reachedFromNetwork: boolean;
  /**
   * The address the server makes its first link of, whether it runs or not:
   * `null` when it picks the link. `selectedUrl` is made of it only while it
   * is listed.
   */
  address: string | null;
  /**
   * Every device that said hello since the server started, connected or not,
   * in the order they first did. Empty while the server is stopped.
   */
  devices: DeviceInfo[];
  /** While running over HTTPS; `null` otherwise. Never the key: the main process keeps it. */
  certificate: DeviceCertificateStatus | null;
}

/**
 * A device that said hello, as a row in the editor shows it.
 *
 * Kept in the server's memory only: a stop forgets every device, and a device
 * is listed again by the next hello its page sends.
 */
export interface DeviceInfo {
  /** The id its browser keeps; every tab of one browser shares it. */
  id: string;
  /** The system, from its user agent: `iPhone`, `Android`, `Mac`… */
  name: string;
  browser: string;
  /** As sent, at most 512 characters. */
  userAgent: string;
  /** Where its stream came from. */
  address: string;
  screen: { width: number; height: number; dpr: number };
  /** Whether its page is a secure context. Without one a browser offers no WebGPU. */
  secureContext: boolean;
  /** The launch its page runs; `null` on the waiting page. */
  launch: string | null;
  state: DeviceState;
  backend: DeviceBackend | null;
  error: string | null;
  /** A stream is open. A device without one stays listed a little while, as offline. */
  connected: boolean;
  /**
   * What its page measured last, over its last two seconds; `null` until the
   * page that runs now has reported. Emptied whenever the device is told to
   * restart, says hello, or loses its last stream: every page is measured on
   * its own.
   */
  stats: DeviceStats | null;
  /**
   * How many times its browser reloaded a page that ended in the foreground,
   * since it was listed — on a phone, a page that ran out of memory. The
   * device's, so it outlives every launch.
   */
  reloads: number;
}

/**
 * One device's lines, as main hands them to every editor window.
 *
 * Its name and browser are stamped as the lines arrive, rather than looked
 * up by its id later: a device leaves the list half a minute after its last
 * stream closes, and every device leaves it when the server changes scheme,
 * while its last lines may still be on their way to a window.
 */
export interface DeviceLogs {
  /** Its id. */
  device: string;
  /** From its user agent, as its row says it. */
  name: string;
  browser: string;
  lines: DeviceLogLine[];
  /** Its lines lost on the way since its last batch. */
  dropped: number;
}

/** A device's frame, saved where the person said. */
export interface DeviceScreenshot {
  /** The file written. */
  path: string;
  /** From the PNG's header: the canvas as the page drew it. */
  width: number;
  height: number;
  /** The file's size. */
  bytes: number;
}

// ------------------------------------------------------------- what crosses to a window

/*
 * What the host says about devices, decoded where it arrives: strict, nothing
 * filled, nothing dropped.
 */

const transport = oneOf(DEVICE_TRANSPORTS);

function decodeStats(value: unknown, path: DecodePath): Decoded<DeviceStats> {
  const stats = new RecordReader(value, path);
  return stats.done({
    fps: stats.read('fps', checks.number),
    p95: stats.read('p95', checks.number),
    frames: stats.read('frames', checks.number),
    drawCalls: stats.read('drawCalls', checks.number),
    triangles: stats.read('triangles', checks.number),
    textures: stats.read('textures', checks.number),
    gpuMemory: stats.read('gpuMemory', checks.number),
    pixelRatio: stats.read('pixelRatio', checks.number),
    width: stats.read('width', checks.number),
    height: stats.read('height', checks.number),
    pinned30: stats.read('pinned30', checks.boolean),
  });
}

function decodeDevice(value: unknown, path: DecodePath): Decoded<DeviceInfo> {
  const device = new RecordReader(value, path);
  const screen = device.record('screen');
  return device.done({
    id: device.read('id', checks.string),
    name: device.read('name', checks.string),
    browser: device.read('browser', checks.string),
    userAgent: device.read('userAgent', checks.string),
    address: device.read('address', checks.string),
    screen: {
      width: screen.read('width', checks.number),
      height: screen.read('height', checks.number),
      dpr: screen.read('dpr', checks.number),
    },
    secureContext: device.read('secureContext', checks.boolean),
    launch: device.read('launch', nullable(checks.string)),
    state: device.read('state', oneOf(['waiting', 'booting', 'running', 'failed'])),
    backend: device.read('backend', nullable(oneOf(['webgpu', 'webgl']))),
    error: device.read('error', nullable(checks.string)),
    connected: device.read('connected', checks.boolean),
    stats: device.decode('stats', orNull(decodeStats)) ?? null,
    reloads: device.read('reloads', checks.number),
  });
}

function decodeUrl(value: unknown, path: DecodePath): Decoded<DeviceUrl> {
  const url = new RecordReader(value, path);
  return url.done({
    address: url.read('address', checks.string),
    label: url.read('label', checks.string),
    url: url.read('url', checks.string),
  });
}

function decodePortHolder(value: unknown, path: DecodePath): Decoded<PortHolder> {
  const holder = new RecordReader(value, path);
  return holder.done({
    pid: holder.read('pid', checks.number),
    program: holder.read('program', nullable(checks.string)),
    sameApp: holder.read('sameApp', checks.boolean),
  });
}

function decodeCertificate(value: unknown, path: DecodePath): Decoded<DeviceCertificateStatus> {
  const certificate = new RecordReader(value, path);
  return certificate.done({
    fingerprint: certificate.read('fingerprint', checks.string),
    renewed: certificate.read('renewed', checks.boolean),
    refusedBy: certificate.read('refusedBy', listOf(checks.string)),
  });
}

function decodeLaunchShown(value: unknown, path: DecodePath): Decoded<DeviceServerStatus['launch']> {
  const launch = new RecordReader(value, path);
  return launch.done({
    id: launch.read('id', checks.string),
    at: launch.read('at', checks.number),
    sceneName: launch.read('sceneName', checks.string),
  });
}

const decodeDevices = listDecoder(decodeDevice);
const decodeUrls = listDecoder(decodeUrl);

/** The device server, as the editor shows it: its state, its links, its devices. */
export function decodeDeviceServerStatus(value: unknown, path: DecodePath = []): Decoded<DeviceServerStatus> {
  const status = new RecordReader(value, path);
  return status.done({
    state: status.read('state', oneOf(['stopped', 'starting', 'running', 'error'])),
    ...(status.has('error') ? { error: status.read('error', checks.string) } : {}),
    transport: status.read('transport', transport),
    port: status.read('port', checks.number),
    requestedPort: status.read('requestedPort', checks.number),
    portHolder: status.decode('portHolder', orNull(decodePortHolder)) ?? null,
    urls: status.decode('urls', decodeUrls) ?? [],
    selectedUrl: status.read('selectedUrl', nullable(checks.string)),
    launch: status.decode('launch', orNull(decodeLaunchShown)) ?? null,
    reachedFromNetwork: status.read('reachedFromNetwork', checks.boolean),
    address: status.read('address', nullable(checks.string)),
    devices: status.decode('devices', decodeDevices) ?? [],
    certificate: status.decode('certificate', orNull(decodeCertificate)) ?? null,
  });
}

function decodeLogLine(value: unknown, path: DecodePath): Decoded<DeviceLogLine> {
  const line = new RecordReader(value, path);
  return line.done({
    level: line.read('level', oneOf(['log', 'warn', 'error'])),
    text: line.read('text', checks.string),
    count: line.read('count', checks.number),
  });
}

const decodeLogLines = listDecoder(decodeLogLine);

/** A batch of the lines a device logged. */
export function decodeDeviceLogs(value: unknown, path: DecodePath = []): Decoded<DeviceLogs> {
  const logs = new RecordReader(value, path);
  return logs.done({
    device: logs.read('device', checks.string),
    name: logs.read('name', checks.string),
    browser: logs.read('browser', checks.string),
    lines: logs.decode('lines', decodeLogLines) ?? [],
    dropped: logs.read('dropped', checks.number),
  });
}

/** A screenshot a device took, as the host saved it. */
export function decodeDeviceScreenshot(value: unknown, path: DecodePath = []): Decoded<DeviceScreenshot> {
  const shot = new RecordReader(value, path);
  return shot.done({
    path: shot.read('path', checks.string),
    width: shot.read('width', checks.number),
    height: shot.read('height', checks.number),
    bytes: shot.read('bytes', checks.number),
  });
}
