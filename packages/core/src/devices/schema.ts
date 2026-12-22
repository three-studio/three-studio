import { prefabKind } from '../assets/kinds';
import { readDocument } from '../assets/libraries';
import { isRecord } from '../conform';
import {
  checked,
  checks,
  invalid,
  listDecoder,
  listOf,
  nullable,
  oneOf,
  orNull,
  RecordReader,
  recordDecoder,
  unwrap,
  versionRefusal,
  type DecodePath,
  type Decoded,
} from '../decoded';
import { createId, idMapOf, isAssetId, type AssetId, type SceneId } from '../ids';
import { jsonOf } from '../json';
import { decodeProjectSettings, decodeSettingsJson, type SettingsJson } from '../settings/values';
import { decodeMaterial } from '../scene/material';
import { decodePhysicsMaterial, type PhysicsMaterialDef } from '../scene/physicsMaterial';
import type { CoreRegistries } from '../registries';
import { prefabJsonOf, type PrefabDoc } from '../scene/prefab';
import type { MaterialDef, SceneDoc } from '../scene/schema';
import { decodeScene, sceneJsonOf } from '../scene/serialization';
import {
  DEVICE_TRANSPORTS,
  type DeviceBackend,
  type DeviceLogLine,
  type DeviceState,
  type DeviceStats,
  type DeviceTransport,
} from './protocol';

export type { DeviceTransport } from './protocol';

/**
 * 2 — the settings are `settings`, the project's overrides by id, read with
 * the main process's registries, in place of `rendering`, `physics` and
 * `loadingScene`.
 */
export const LAUNCH_SNAPSHOT_VERSION = 2;

/**
 * What a device launch runs: the editor's in-memory state, as Play would run it.
 *
 * Read from memory rather than from disk, because the point of launching on a
 * phone is to see what is on screen — unsaved edits included — and launching
 * may not save. Scripts are not in it: the main process compiles them from
 * disk, as Play does. Every other scene is read from disk when asked for, as
 * Play does too.
 */
export interface LaunchSnapshot {
  version: typeof LAUNCH_SNAPSHOT_VERSION;
  /**
   * The scene on screen — in Prefab Mode, the scene the prefab was opened from.
   *
   * `id` and `name` are the window's, never the document's own `id`: the
   * window's id is what the project's scene list and every reference use, and
   * the entry is always answered from here, so it needs no file on disk.
   */
  entry: { id: SceneId; name: string; scene: SceneDoc };
  /** The asset store's, with Prefab Mode's unsaved edits composed in. */
  materials: ReadonlyMap<AssetId, MaterialDef>;
  /** The asset store's, by asset id: what a collider linking one is built with. */
  physicsMaterials: ReadonlyMap<AssetId, PhysicsMaterialDef>;
  prefabs: ReadonlyMap<AssetId, PrefabDoc>;
  /** The project's settings as the window holds them: overrides by id, as `project.json` does. */
  settings: SettingsJson;
}

/**
 * A launch snapshot as it crosses the bridge: the same, with its two kinds of
 * document written as text.
 *
 * A document holds Maps, and Electron's table of what its context bridge can
 * carry lists no Map. The window encodes a snapshot as it sends it, with
 * `jsonOf`, and the main process reads it back; Play, which never leaves the
 * window, keeps its documents as they are and encodes nothing. The libraries
 * cross as records keyed by asset id, which the main reads back into Maps.
 */
export interface LaunchSnapshotJson {
  version: typeof LAUNCH_SNAPSHOT_VERSION;
  entry: { id: SceneId; name: string; sceneJson: string };
  materials: Record<string, MaterialDef>;
  physicsMaterials: Record<string, PhysicsMaterialDef>;
  /** Each prefab's JSON, by asset id. */
  prefabs: Record<string, string>;
  settings: SettingsJson;
}

/** A snapshot as the main process holds it once it has read it. */
export interface ReceivedLaunch {
  readonly snapshot: LaunchSnapshot;
  /**
   * The entry scene's text as it arrived, which is what a device is served:
   * reading it proved it is a scene, and writing it out again, key-sorted, would
   * cost more than reading it did, at every launch and every live reload.
   */
  readonly entryJson: string;
}

export function encodeLaunchSnapshot(registries: CoreRegistries, snapshot: LaunchSnapshot): LaunchSnapshotJson {
  const prefabs: Record<string, string> = {};
  for (const [id, prefab] of snapshot.prefabs) prefabs[id] = jsonOf(prefabJsonOf(registries, prefab));
  return {
    version: snapshot.version,
    entry: {
      id: snapshot.entry.id,
      name: snapshot.entry.name,
      sceneJson: jsonOf(sceneJsonOf(registries, snapshot.entry.scene)),
    },
    materials: Object.fromEntries(snapshot.materials),
    physicsMaterials: Object.fromEntries(snapshot.physicsMaterials),
    prefabs,
    settings: snapshot.settings,
  };
}

/*
 * ------------------------------------------------------------- the settings
 */

// ------------------------------------------------------------- a launch, decoded

const entryJsonOf = (value: unknown, path: DecodePath): Decoded<LaunchSnapshotJson['entry']> => {
  const entry = new RecordReader(value, path);
  return entry.done({
    id: entry.read('id', checks.sceneId),
    name: entry.read('name', checks.string),
    sceneJson: entry.read('sceneJson', checks.string),
  });
};

const decodeMaterials = recordDecoder(checks.assetId, decodeMaterial);
const decodePhysicsMaterials = recordDecoder(checks.assetId, decodePhysicsMaterial);
const decodePrefabTexts = recordDecoder(checks.assetId, (value, path) =>
  typeof value === 'string' ? { ok: true, value } : { ok: false, diagnostics: [invalid(path, 'a prefab as text', value)] },
);

/**
 * A launch as a window sends it, decoded where it arrives: its version first,
 * alone, then every part strict — the documents as text, each library by asset
 * id, the settings an object of JSON values. The documents and the settings are
 * decoded with the registries, by `receiveLaunch`.
 */
export function decodeLaunchSnapshotJson(value: unknown, path: DecodePath = []): Decoded<LaunchSnapshotJson> {
  if (isRecord(value) && value['version'] !== LAUNCH_SNAPSHOT_VERSION) {
    return versionRefusal(value['version'], LAUNCH_SNAPSHOT_VERSION, path);
  }
  const launch = new RecordReader(value, path);
  return launch.done({
    version: launch.read('version', oneOf([LAUNCH_SNAPSHOT_VERSION])),
    entry: launch.decode('entry', entryJsonOf) ?? { id: checks.sceneId.standIn, name: '', sceneJson: '' },
    materials: launch.decode('materials', decodeMaterials) ?? {},
    physicsMaterials: launch.decode('physicsMaterials', decodePhysicsMaterials) ?? {},
    prefabs: launch.decode('prefabs', decodePrefabTexts) ?? {},
    settings: launch.decode('settings', decodeSettingsJson) ?? {},
  });
}

/**
 * A decoded launch, its documents read with the registries: the entry scene and
 * each prefab as a file is read, which keeps a component of a type this build
 * does not define as found. A document its decoder refuses refuses the launch,
 * in words naming it, and so does a setting — nothing here is filled in. The
 * settings stay as they came, overrides by id, for the manifest to carry.
 */
export function receiveLaunch(registries: CoreRegistries, json: LaunchSnapshotJson): ReceivedLaunch {
  unwrap(decodeProjectSettings(registries, json.settings), 'The launch\'s settings');
  const prefabs = new Map<AssetId, PrefabDoc>();
  for (const [assetId, text] of idMapOf(json.prefabs, isAssetId)) {
    prefabs.set(assetId, unwrap(readDocument(registries, prefabKind, text, assetId), `Prefab ${assetId}`));
  }
  return {
    snapshot: {
      version: json.version,
      entry: { id: json.entry.id, name: json.entry.name, scene: unwrap(decodeScene(registries, json.entry.sceneJson), `Scene ${json.entry.name}`) },
      materials: idMapOf(json.materials, isAssetId),
      physicsMaterials: idMapOf(json.physicsMaterials, isAssetId),
      prefabs,
      settings: json.settings,
    },
    entryJson: json.entry.sceneJson,
  };
}

/**
 * What the main process keeps of the devices between runs, in `devices.json`:
 * what it makes, never what a person chooses — those are settings
 * (`devices/settings.ts`).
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
