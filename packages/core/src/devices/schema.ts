import { conform, conformPatch, isRecord } from '../conform';
import { conformMaterial } from '../guards';
import {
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
  type Check,
  type DecodePath,
  type Decoded,
} from '../decoded';
import { createId, idMapOf, isAssetId, isSceneId, type AssetId, type SceneId } from '../ids';
import { jsonOf } from '../json';
import {
  conformPhysicsSettings,
  createPhysicsSettings,
  createRenderingSettings,
  decodePhysicsSettings,
  decodeRenderingSettings,
  type PhysicsSettings,
  type RenderingSettings,
} from '../project/schema';
import { decodeMaterial } from '../scene/material';
import { conformPhysicsMaterial, decodePhysicsMaterial, type PhysicsMaterialDef } from '../scene/physicsMaterial';
import type { CoreRegistries } from '../registries';
import { decodePrefab, prefabJsonOf, type PrefabDoc } from '../scene/prefab';
import type { MaterialDef, SceneDoc } from '../scene/schema';
import { decodeScene, sceneJsonOf } from '../scene/serialization';
import {
  DEVICE_TRANSPORTS,
  isDeviceTransport,
  type DeviceBackend,
  type DeviceLogLine,
  type DeviceState,
  type DeviceStats,
  type DeviceTransport,
} from './protocol';

export type { DeviceTransport } from './protocol';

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
  /** The project's current settings, as held in memory. */
  rendering: RenderingSettings;
  physics: PhysicsSettings;
  loadingScene: SceneId | null;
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
  rendering: RenderingSettings;
  physics: PhysicsSettings;
  loadingScene: SceneId | null;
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
    rendering: snapshot.rendering,
    physics: snapshot.physics,
    loadingScene: snapshot.loadingScene,
  };
}

/**
 * A library that arrived from elsewhere, read by asset id: empty when it is not
 * a record, and without the keys that are no id.
 */
function libraryOf(value: unknown): Map<AssetId, unknown> {
  return idMapOf(isRecord(value) ? value : {}, isAssetId);
}

/**
 * A snapshot, made safe where it arrives in the main process.
 *
 * Whatever the renderer sent: a project's own script can call the bridge with
 * anything, and what it sends becomes the files a phone downloads. Each part
 * goes through the reading its kind already has — a scene and a prefab as a
 * file is read, which keeps a component of a type this build does not define
 * as found; a material and the settings against their factories, which drop a
 * field they do not know: nothing here is kept on disk, and the renderer that
 * sends it ships in the same build.
 *
 * Refused outright when it cannot be read as a launch at all: a version this
 * build does not know, which includes version 1's documents sent as objects; an
 * entry scene with no id and name to serve it under; a scene or a prefab its
 * decoder refuses.
 */
export function conformLaunchSnapshot(registries: CoreRegistries, value: unknown): ReceivedLaunch {
  if (!isRecord(value)) {
    throw new Error('A launch snapshot is an object.');
  }
  if (value['version'] !== LAUNCH_SNAPSHOT_VERSION) {
    throw new Error(`This build cannot launch a snapshot of version ${String(value['version'])}.`);
  }
  const given = value['entry'];
  const { id, name, sceneJson } = isRecord(given) ? given : {};
  if (!isSceneId(id) || typeof name !== 'string') {
    throw new Error('A launch snapshot names its entry scene by id and name.');
  }
  if (typeof sceneJson !== 'string') {
    throw new Error('A launch snapshot carries its entry scene as text.');
  }

  const materials = new Map<AssetId, MaterialDef>();
  for (const [assetId, material] of libraryOf(value['materials'])) {
    materials.set(assetId, conformMaterial(material));
  }
  const physicsMaterials = new Map<AssetId, PhysicsMaterialDef>();
  for (const [assetId, material] of libraryOf(value['physicsMaterials'])) {
    physicsMaterials.set(assetId, conformPhysicsMaterial(material));
  }
  const prefabs = new Map<AssetId, PrefabDoc>();
  for (const [assetId, text] of libraryOf(value['prefabs'])) {
    if (typeof text === 'string') prefabs.set(assetId, unwrap(decodePrefab(registries, text, assetId), `Prefab ${assetId}`));
  }
  const loadingScene = value['loadingScene'];

  return {
    snapshot: {
      version: LAUNCH_SNAPSHOT_VERSION,
      entry: { id, name, scene: unwrap(decodeScene(registries, sceneJson), `Scene ${name}`) },
      materials,
      physicsMaterials,
      prefabs,
      rendering: conform(value['rendering'], createRenderingSettings()),
      physics: conformPhysicsSettings(value['physics']),
      loadingScene: isSceneId(loadingScene) ? loadingScene : null,
    },
    entryJson: sceneJson,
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
 * id, the settings as `project.json` reads them. The documents are decoded with
 * the registries, by `receiveLaunch`.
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
    rendering: launch.decode('rendering', decodeRenderingSettings) ?? createRenderingSettings(),
    physics: launch.decode('physics', decodePhysicsSettings) ?? createPhysicsSettings(),
    loadingScene: launch.read('loadingScene', nullable(checks.sceneId)),
  });
}

/**
 * A decoded launch, its documents read with the registries: the entry scene and
 * each prefab as a file is read, which keeps a component of a type this build
 * does not define as found. A document its decoder refuses refuses the launch,
 * in words naming it — nothing here is filled in.
 */
export function receiveLaunch(registries: CoreRegistries, json: LaunchSnapshotJson): ReceivedLaunch {
  const prefabs = new Map<AssetId, PrefabDoc>();
  for (const [assetId, text] of idMapOf(json.prefabs, isAssetId)) {
    prefabs.set(assetId, unwrap(decodePrefab(registries, text, assetId), `Prefab ${assetId}`));
  }
  return {
    snapshot: {
      version: json.version,
      entry: { id: json.entry.id, name: json.entry.name, scene: unwrap(decodeScene(registries, json.entry.sceneJson), `Scene ${json.entry.name}`) },
      materials: idMapOf(json.materials, isAssetId),
      physicsMaterials: idMapOf(json.physicsMaterials, isAssetId),
      prefabs,
      rendering: json.rendering,
      physics: json.physics,
      loadingScene: json.loadingScene,
    },
    entryJson: json.entry.sceneJson,
  };
}

export const DEVICE_SETTINGS_VERSION = 1;

/** The port asked for first, unless someone chose another. */
export const DEFAULT_DEVICE_PORT = 7700;

/**
 * What every device is launched with beyond what the project says: a way to
 * see a phone otherwise — on WebGL2, at another pixel ratio, with its numbers
 * on screen — without touching the project. One set for every device.
 */
export interface DeviceLaunchOptions {
  /**
   * Draw with WebGL2 even where WebGPU is offered. Served in the `build.json`
   * a device fetches, so the player reads it as it reads any export's, and
   * every device restarts on it.
   */
  forceWebGL: boolean;
  /**
   * The highest ratio a device draws at, 1 to 3 as the project's own setting
   * takes; `null` keeps the project's. Served in `build.json` too.
   */
  maxPixelRatio: number | null;
  /** Each device draws its numbers in a corner. Sent down the stream: no restart. */
  stats: boolean;
}

/** As the project says: nothing forced, its own pixel ratio, no numbers on screen. */
export function createDeviceLaunchOptions(): DeviceLaunchOptions {
  return { forceWebGL: false, maxPixelRatio: null, stats: false };
}

/**
 * What the device server keeps between runs, in the app's data directory.
 *
 * Per machine, never in the project: the token is a secret, and a phone's
 * bookmark — the port and the token — has to survive opening another project.
 */
export interface DeviceSettings {
  version: number;
  /**
   * The port asked for first. When something else holds it, the server takes
   * the next free one for that run only, and the file keeps this one, so a
   * bookmark works again as soon as the port is free.
   */
  port: number;
  /** The first segment of every URL the server answers. See `createDeviceToken`. */
  token: string;
  /**
   * Plain HTTP unless someone chose HTTPS. A setting rather than a literal in
   * any URL, so that every link, every QR code and the client follow it.
   */
  transport: DeviceTransport;
  /**
   * The IPv4 address the link is made of — what the QR code shows — or `null`
   * to let the server pick one.
   *
   * An address rather than an interface: Tailscale's address stays the same
   * from one connection to the next while its `utunN` interface changes. While
   * the address is not connected — another Wi-Fi, a lease that moved — the
   * link is chosen as if nobody had, which puts the Wi-Fi first anyway, and the
   * file keeps the choice, so it applies again when the network comes back.
   */
  address: string | null;
  /**
   * Whether every device relaunches by itself a second after each change made
   * in the editor. Off unless someone turns it on: a phone that restarts on
   * every edit is a surprise nobody asked for.
   *
   * Kept here rather than in a window, so every window shows the same choice;
   * the server does nothing with it. What changed lives in the editor's
   * stores, so the editor is what relaunches.
   */
  liveReload: boolean;
  /**
   * Kept per machine rather than in the project: they are how this person
   * looks at their phones today, not how the game is made — an export never
   * carries them.
   */
  launchOptions: DeviceLaunchOptions;
  /**
   * A project's path → the folder its last screenshot was saved in, where the
   * next one's Save dialog opens. By path, since a project has no id — its
   * recent entry is kept by path for the same reason — and here rather than in
   * the project, since a folder on this computer means nothing on another.
   * Written by the main process alone, as a screenshot is saved.
   */
  screenshotFolders: Record<string, string>;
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

export function createDeviceSettings(): DeviceSettings {
  return {
    version: DEVICE_SETTINGS_VERSION,
    port: DEFAULT_DEVICE_PORT,
    token: createDeviceToken(),
    transport: 'http',
    address: null,
    liveReload: false,
    launchOptions: createDeviceLaunchOptions(),
    screenshotFolders: {},
  };
}

/** A port a server can listen on. `conform` checks it is a number, not which one. */
function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

/**
 * Four decimal octets, written the way `os.networkInterfaces()` writes them —
 * the only addresses the server ever lists, so the only ones worth keeping.
 * `conform` would keep any string here, since that is what a `null` field
 * accepts everywhere else at the boundary.
 */
function isDeviceAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const octets = value.split('.');
  return (
    octets.length === 4 &&
    octets.every((octet) => /^(?:0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255)
  );
}

/**
 * A cap the project's own setting could hold — 1 to 3 — or `null` for the
 * project's. Checked by hand, from the value as it was given: `conform` reads
 * a `null` field as one that takes a string, so it would keep `'2'` there and
 * drop a number.
 */
function isPixelRatioCap(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && value >= 1 && value <= 3);
}

/** The cap a value holds, or `null` — the project's — when it holds none that will do. */
function pixelRatioCapOf(options: unknown): number | null {
  const cap = isRecord(options) ? options['maxPixelRatio'] : null;
  return isPixelRatioCap(cap) ? cap : null;
}

/**
 * The screenshot folders a file names, entry by entry: a project's path and a
 * folder, both strings with something in them. Read by hand, since `conform`
 * reads an object by the factory's own keys, and the factory's map has none.
 */
function screenshotFoldersOf(value: unknown): Record<string, string> {
  const folders: Record<string, string> = {};
  if (!isRecord(value)) return folders;
  for (const [project, folder] of Object.entries(value)) {
    if (project !== '' && typeof folder === 'string' && folder !== '') folders[project] = folder;
  }
  return folders;
}

/**
 * What a server runs on, from whatever the file holds.
 *
 * Filled from the factory, then four checks `conform` cannot make, since each
 * of these is a number or a string like any other: a port that can be listened
 * on, a token worth keeping, a transport this build can serve, an address the
 * server could list. Anything else takes the factory's value.
 *
 * This is a reading, not a repair. What the file holds beyond it — a field a
 * newer build added, a transport it knows — is somebody's, and stays there:
 * keeping the file as found is the loader's job, not this one's.
 */
export function conformDeviceSettings(value: unknown): DeviceSettings {
  const factory = createDeviceSettings();
  const settings = conform(value, factory);
  return {
    ...settings,
    port: isPort(settings.port) ? settings.port : factory.port,
    token: isUsableDeviceToken(settings.token) ? settings.token : factory.token,
    transport: isDeviceTransport(settings.transport) ? settings.transport : factory.transport,
    address: isDeviceAddress(settings.address) ? settings.address : factory.address,
    launchOptions: {
      ...settings.launchOptions,
      maxPixelRatio: pixelRatioCapOf(isRecord(value) ? value['launchOptions'] : null),
    },
    screenshotFolders: screenshotFoldersOf(isRecord(value) ? value['screenshotFolders'] : null),
  };
}

/**
 * What the renderer may change in the settings.
 *
 * The port, the address the link is made of, the transport, live reload, and
 * the launch options it names — each one alone, so that ticking one option
 * leaves the others as the file has them. Never the token: the renderer is
 * where a project's own scripts run, and a token one of them chose would be a
 * link it already knows. Never the version, which is the file's to say. Never
 * a screenshot folder: the person names one in a Save dialog, which the main
 * process shows.
 */
export type DeviceSettingsPatch = Partial<
  Pick<DeviceSettings, 'port' | 'address' | 'transport' | 'liveReload'>
> & { launchOptions?: Partial<DeviceLaunchOptions> };

/**
 * The launch options a patch names, each conformed; the rest left out.
 *
 * Conformed apart from the settings' patch, which would conform them as one
 * whole value: every option the caller did not name would come back as the
 * factory's, and be written over the file's.
 */
function conformLaunchOptionsPatch(value: unknown): Partial<DeviceLaunchOptions> {
  const patch: Partial<DeviceLaunchOptions> = conformPatch(value, createDeviceLaunchOptions());
  delete patch.maxPixelRatio;
  if (isRecord(value) && 'maxPixelRatio' in value) {
    const cap = value['maxPixelRatio'];
    if (isPixelRatioCap(cap)) patch.maxPixelRatio = cap;
  }
  return patch;
}

/**
 * A patch, reduced to what it may change.
 *
 * A port out of range, or an address that is not one, is left out rather than
 * replaced by the factory's: the caller asked to change one thing, and the
 * honest answer to nonsense is to change nothing. `null` stays: it is how the
 * choice of an address is given back to the server.
 */
export function conformDeviceSettingsPatch(value: unknown): DeviceSettingsPatch {
  const model: Required<Omit<DeviceSettingsPatch, 'launchOptions'>> = {
    port: DEFAULT_DEVICE_PORT,
    address: null,
    transport: 'http',
    liveReload: false,
  };
  const patch: DeviceSettingsPatch = conformPatch(value, model);
  if (patch.port !== undefined && !isPort(patch.port)) delete patch.port;
  if (typeof patch.address === 'string' && !isDeviceAddress(patch.address)) delete patch.address;
  if (patch.transport !== undefined && !isDeviceTransport(patch.transport)) delete patch.transport;
  if (isRecord(value) && 'launchOptions' in value) {
    const launchOptions = conformLaunchOptionsPatch(value['launchOptions']);
    // Options that change nothing this build knows are no change at all.
    if (Object.keys(launchOptions).length > 0) patch.launchOptions = launchOptions;
  }
  return patch;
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
   * The settings' address, whether the server runs or not: `null` when the
   * server picks the link. `selectedUrl` is made of it only while it is
   * listed.
   */
  address: string | null;
  /** The settings' live reload, whether the server runs or not. */
  liveReload: boolean;
  /** The settings' launch options, whether the server runs or not. */
  launchOptions: DeviceLaunchOptions;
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
 * What the host and a window say about devices, decoded where it arrives:
 * strict, nothing filled, nothing dropped. A patch's values are checked by the
 * rule the server's settings keep — refused rather than dropped, since the host
 * and the window ship in one build and a wrong one is a defect or a script's.
 */

const port: Check<number> = {
  expected: 'a port, an integer from 1 to 65535',
  is: (value): value is number => typeof value === 'number' && isPort(value),
  standIn: DEFAULT_DEVICE_PORT,
};
const address: Check<string | null> = nullable({ expected: 'an IPv4 address', is: isDeviceAddress, standIn: '' });
const transport = oneOf(DEVICE_TRANSPORTS);
const pixelRatioCap: Check<number | null> = {
  expected: 'a pixel ratio from 1 to 3, or null',
  is: isPixelRatioCap,
  standIn: null,
};

function readLaunchOptions(options: RecordReader): DeviceLaunchOptions {
  return {
    forceWebGL: options.read('forceWebGL', checks.boolean),
    maxPixelRatio: options.read('maxPixelRatio', pixelRatioCap),
    stats: options.read('stats', checks.boolean),
  };
}

/**
 * What a window asks to change of the server's settings: the fields it names,
 * each by its rule, and the launch options it names, each alone. The token, the
 * version and the screenshot folders are no fields of a patch, so a project's
 * script cannot choose them.
 */
export function decodeDeviceSettingsPatch(value: unknown, path: DecodePath = []): Decoded<DeviceSettingsPatch> {
  const patch = new RecordReader(value, path);
  return patch.done({
    ...(patch.has('port') ? { port: patch.read('port', port) } : {}),
    ...(patch.has('address') ? { address: patch.read('address', address) } : {}),
    ...(patch.has('transport') ? { transport: patch.read('transport', transport) } : {}),
    ...(patch.has('liveReload') ? { liveReload: patch.read('liveReload', checks.boolean) } : {}),
    ...(patch.has('launchOptions') ? { launchOptions: readLaunchOptionsPatch(patch.record('launchOptions')) } : {}),
  });
}

function readLaunchOptionsPatch(options: RecordReader): Partial<DeviceLaunchOptions> {
  return {
    ...(options.has('forceWebGL') ? { forceWebGL: options.read('forceWebGL', checks.boolean) } : {}),
    ...(options.has('maxPixelRatio') ? { maxPixelRatio: options.read('maxPixelRatio', pixelRatioCap) } : {}),
    ...(options.has('stats') ? { stats: options.read('stats', checks.boolean) } : {}),
  };
}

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
    liveReload: status.read('liveReload', checks.boolean),
    launchOptions: readLaunchOptions(status.record('launchOptions')),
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
