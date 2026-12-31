import {
  RecordReader,
  checks,
  decodeJson,
  decodeLibraries,
  decodeLibraryTexts,
  decodeProjectSettings,
  decodeScene,
  decodeSettingsJson,
  encodeLibraries,
  invalid,
  jsonOf,
  recordDecoder,
  sceneJsonOf,
  unwrap,
  type CoreRegistries,
  type DecodePath,
  type Decoded,
  type Decoder,
  type Libraries,
  type LibraryTexts,
  type LibraryValues,
  type SceneDoc,
  type SceneId,
  type SettingsJson,
} from '@three-studio/core';

/**
 * What a device launch runs: the editor's in-memory state, as Play would run it.
 *
 * Read from memory rather than from disk, because the point of launching on a
 * phone is to see what is on screen — unsaved edits included — and launching
 * may not save. Scripts are not in it: the main process compiles them from
 * disk, as Play does. Every other scene is read from disk when asked for, as
 * Play does too.
 *
 * It bears no version: it goes from a window to the main process of the same
 * build and is never saved, so no other build can read it.
 */
export interface LaunchSnapshot {
  /**
   * The scene on screen — in Prefab Mode, the scene the prefab was opened from.
   *
   * `id` and `name` are the window's, never the document's own `id`: the
   * window's id is what the project's scene list and every reference use, and
   * the entry is always answered from here, so it needs no file on disk.
   */
  readonly entry: { readonly id: SceneId; readonly name: string; readonly scene: SceneDoc };
  /**
   * Every library kind's documents, a module's with the kernel's: the asset
   * store's, the prefabs with Prefab Mode's unsaved edits composed in.
   */
  readonly libraries: Libraries;
  /** The project's settings as the window holds them: overrides by id, as `project.json` does. */
  readonly settings: SettingsJson;
}

/**
 * A launch snapshot as it crosses the bridge: the same, every document written
 * as text.
 *
 * A scene and a prefab hold Maps, and Electron's table of what its context
 * bridge can carry lists no Map. The window encodes a snapshot as it sends it,
 * with `jsonOf`, and the main process reads it back; Play, which never leaves
 * the window, keeps its documents as they are and encodes nothing.
 */
export interface LaunchSnapshotJson {
  entry: { id: SceneId; name: string; sceneJson: string };
  libraries: LibraryTexts;
  settings: SettingsJson;
}

/**
 * A launch as the main process holds it, every part of it read by the registries
 * once and kept as it arrived, since that is what a device is served: writing a
 * document out again would cost more than reading it did, at every launch and
 * every live reload.
 */
export interface ReceivedLaunch {
  readonly entry: LaunchSnapshotJson['entry'];
  /** The JSON of each document, as a build's manifest holds it. */
  readonly libraries: LibraryValues;
  readonly settings: SettingsJson;
}

export function encodeLaunchSnapshot(registries: CoreRegistries, snapshot: LaunchSnapshot): LaunchSnapshotJson {
  const { entry, settings } = snapshot;
  const libraries = Object.entries(encodeLibraries(registries, snapshot.libraries)).map(([kind, documents]) => [
    kind,
    Object.fromEntries(Object.entries(documents).map(([id, value]) => [id, jsonOf(value)])),
  ]);
  return {
    entry: { id: entry.id, name: entry.name, sceneJson: jsonOf(sceneJsonOf(registries, entry.scene)) },
    libraries: Object.fromEntries(libraries),
    settings,
  };
}

const entryJsonOf = (value: unknown, path: DecodePath): Decoded<LaunchSnapshotJson['entry']> => {
  const entry = new RecordReader(value, path);
  return entry.done({
    id: entry.read('id', checks.sceneId),
    name: entry.read('name', checks.string),
    sceneJson: entry.read('sceneJson', checks.string),
  });
};

/**
 * A launch as a window sends it, decoded where it arrives, every part strict —
 * the documents as text, by kind and by asset id, the settings an object of
 * JSON values. The documents and the settings are decoded with the registries,
 * by `receiveLaunch`.
 */
export function decodeLaunchSnapshotJson(value: unknown, path: DecodePath = []): Decoded<LaunchSnapshotJson> {
  const launch = new RecordReader(value, path);
  return launch.done({
    entry: launch.decode('entry', entryJsonOf) ?? { id: checks.sceneId.standIn, name: '', sceneJson: '' },
    libraries: launch.decode('libraries', decodeLibraryTexts) ?? {},
    settings: launch.decode('settings', decodeSettingsJson) ?? {},
  });
}

/** A document's text, read as the JSON it is: what it says is its kind's to read. */
const decodeText: Decoder<unknown> = (value, path) =>
  typeof value === 'string' ? decodeJson(value, path) : { ok: false, diagnostics: [invalid(path, 'a document as text', value)] };
const decodeTexts = recordDecoder(checks.string, recordDecoder(checks.assetId, decodeText));

/**
 * A decoded launch, proven with the registries: the settings, the entry scene as
 * its file is read, and each document by its kind. What any of them refuses
 * refuses the launch, in words naming the document by its kind and its id, and
 * nothing here is filled in; a component of a type this build does not define,
 * and a document of a kind it does not, stay as they came.
 */
export function receiveLaunch(registries: CoreRegistries, launch: LaunchSnapshotJson): ReceivedLaunch {
  const { entry, settings } = launch;
  unwrap(decodeProjectSettings(registries, settings), "The launch's settings");
  unwrap(decodeScene(registries, entry.sceneJson), `Scene ${entry.name}`);
  const libraries = unwrap(decodeTexts(launch.libraries, []), "The launch's documents");
  unwrap(decodeLibraries(registries, libraries), "The launch's documents");
  return { entry, libraries, settings };
}
