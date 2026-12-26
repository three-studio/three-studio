import { isRecord } from '../conform';
import {
  checked,
  checks,
  listDecoder,
  listOf,
  nullable,
  recordDecoder,
  RecordReader,
  shown,
  type DecodePath,
  type Decoded,
  type Decoder,
} from '../decoded';
import type { SceneId } from '../ids';
import { decodeSettingsJson, type SettingsJson } from '../settings/values';
import type { LibraryValues } from './libraries';
import type { AssetSettingsJson } from './schema';

/*
 * What an exported build carries beside the player: where each file is, and
 * `build.json`, which says what they are.
 */

/**
 * Shape of the files an exported build carries beside the player.
 *
 * Since format 7 the player and its data are written together and never need
 * to read each other across versions: an export always copies the player it
 * came with, and the device server serves the editor's own. The number is no
 * longer what lets a player read an older build — it is what lets a player say
 * plainly that the folder holds another version's data, which is what a
 * player dropped onto an old build, or a half-copied folder, comes to.
 */
/**
 * 2 — `build.json` carries `textureEncodings`, naming the images whose file
 * name does not say how they store light. Additive: a player that does not
 * know the field decodes an Ultra HDR image as the JPEG it is, which is a sky
 * that casts no light rather than a build that fails to open.
 *
 * 3 — `build.json` carries `assetSettings`, what each asset was imported with.
 * The sidecars stay in the project, so without this a model exported at ×0.01
 * ships at its file's own scale and the build does not look like the editor.
 * Additive again, and `textureEncodings` stays: it is subsumed by this but a
 * player from before format 3 reads only that one.
 *
 * 4 — `build.json` carries the asset table, the materials and the prefabs that
 * were `assets.json`, `materials.json` and `prefabs.json` beside it. Six
 * requests before the first frame become three, and the three that go were
 * small, always needed, and always fetched.
 *
 * 5 — every scene is `scenes/<sceneId>.json`, and `scenes` lists ids rather
 * than files. The first that was not additive: a moved file has nothing to
 * fall back to and nothing left where it was.
 *
 * 6 — `build.json` carries `physics`, the project's gravity and step.
 *
 * 7 — the layout of `BUILD_LAYOUT`: the player in `player/`, the project in
 * `game/`, and every path in `build.json` relative to `build.json` itself.
 * Every file but the page and the manifests is named by its content —
 * scenes, scripts and a model's side files included — so a visitor's cache
 * can never mix two builds. `scenes` lists `{ id, name, path }`, which is
 * where `sceneNames` and `buildScenePath` went. Every field is required, and
 * the player reads this format and no other; see `BuildManifest`.
 *
 * 8 — `physics` carries the collision layers and the pairs that pass through
 * each other. An export copies the player it came with, so this only lets a
 * player of 7 dropped beside this data say so, rather than build every
 * collider on one layer.
 *
 * And `settings` carries the project's settings as `project.json` holds them —
 * overrides by id, read by the player with its registries — in place of
 * `rendering`, `physics` and `loadingScene`: a setting added later rides in it
 * with no format moving.
 *
 * And what ships of each asset kind is in two tables by kind, `libraries` and
 * `bundles`, in place of `materials`, `prefabs` and `scripts`: a kind added
 * later, a module's included, ships with no field of its own. The physics
 * materials a shipped scene links to are among them; a player of 7 would build
 * every linked collider with its own values. `textureEncodings` is gone, each
 * image's encoding being in its `assetSettings`.
 *
 * And `modules` names those of the player's the game runs on, which it loads
 * before it reads the rest. A player of 7 holds every module in one file.
 */
export const BUILD_FORMAT_VERSION = 8;

/**
 * Where everything is in an exported build, said once.
 *
 * The export owns these names in the folder it writes, and nothing else there:
 * whatever an author keeps beside a build — a repository's `.git`, a README, a
 * `CNAME` — is never read, written or listed. Read by the exporter, by the
 * player (which finds the manifest here), by the device server (which serves
 * the same layout) and by the Package dialog (which says which names are the
 * build's).
 */
export const BUILD_LAYOUT = {
  /** The page. */
  page: 'index.html',
  /** Its icon, beside it. */
  icon: 'favicon.svg',
  /** What the export wrote, with a digest of each file, for a verifier. */
  files: 'files.json',
  /** The prebuilt engine, the same for every game. */
  player: 'player',
  /** Everything of the project's: the manifest, the scenes, the assets and the scripts. */
  game: 'game',
  /** The first thing the player reads. */
  manifest: 'game/build.json',
} as const;

/** One scene a build ships. */
export interface BuildScene {
  readonly id: SceneId;
  /**
   * What the author called it: what a script may name it by, and what
   * `scenes.current` answers in the build as it does in Play. An alias, never
   * an address — the first scene under a name keeps it.
   */
  readonly name: string;
  /** Where the scene is, relative to `build.json`. */
  readonly path: string;
}

/**
 * `build.json` — everything the player needs before the first frame except the
 * entry scene and the compiled scripts.
 *
 * Declared here rather than at either end, because it crosses a boundary
 * neither side can import across: the exporter writes it from the main process
 * and the player reads it in a browser, through `decodeBuildManifest`. It used
 * to be stated three times — written from an unannotated literal, read back
 * through an interface kept by hand, and restated in part a third time for the
 * entry scene.
 *
 * **Every field is required, and none is ever kept for an older reader.** This
 * file is only ever read by the player copied beside it in the same export, so
 * a field it no longer needs is simply gone, and a player meeting another
 * format says so instead of guessing. `files.json`, which tools outside this
 * repository read, keeps every field it has ever had.
 *
 * **Every path in it is relative to `build.json` itself**, so the player has
 * one way to resolve them and the device server can serve the same layout.
 *
 * **An asset is in it once**: a file in `assets`, a document in `libraries`, or
 * part of its kind's file in `bundles`.
 */
export interface BuildManifest {
  readonly formatVersion: number;
  readonly title: string;
  /**
   * The player's modules the game runs on, by id; `null` for all it has, as a
   * device has whatever Play does. Read, and loaded, before the rest: a setting,
   * an asset's settings and a document are read by what they register.
   */
  readonly modules: readonly string[] | null;
  /**
   * The project's settings, as `project.json` holds them: overrides by id. The
   * loading scene is the build's — `null` when its scene does not ship — and a
   * device's launch options are laid over it as it is served.
   */
  readonly settings: SettingsJson;
  /**
   * Every scene in the build, entry point first; the rest ship for a script to
   * load later. A reference is an id, never a name and never a path — the path
   * is where the file is, and the name is what an author reads.
   */
  readonly scenes: readonly BuildScene[];
  /** Asset id → its file, so nothing in a scene is a file name. */
  readonly assets: Readonly<Record<string, string>>;
  /**
   * What each of those was imported with. The sidecars stay in the project, so
   * without this a model imported at ×0.01 would ship at its file's own scale,
   * and an Ultra HDR image, which is a `.jpg`, would be decoded as an ordinary
   * photograph — perfectly, and with every stop above white gone. JSON, as the
   * bridge carries them: the player reads each by its kind with its registries.
   */
  readonly assetSettings: Readonly<Record<string, AssetSettingsJson>>;
  /**
   * The documents that ship — materials, prefabs, a module's —, by kind then by
   * asset id, each as the JSON of its file. Only what a shipped scene links to:
   * an unused material is no more part of a build than an unused texture is. A
   * kind that ships none is absent.
   *
   * JSON and not documents: a prefab keeps its entities in a Map, which a
   * manifest cannot say, and each carries its kind's version, which its kind
   * checks (`decodeLibraries`).
   */
  readonly libraries: LibraryValues;
  /**
   * The one file a kind's assets ship as, by kind: the compiled scripts. A kind
   * with nothing to ship is absent.
   *
   * Named here rather than probed for. A static server that answers 404s with
   * its index page — which many do — returns 200 and HTML for a file that is
   * not there, so asking the server whether the bundle exists is not a question
   * that can be answered reliably.
   */
  readonly bundles: Readonly<Record<string, string>>;
}

const decodeBuildScene: Decoder<BuildScene> = (value, path) => {
  const scene = new RecordReader(value, path);
  return scene.done({
    id: scene.read('id', checks.sceneId),
    name: scene.read('name', checks.string),
    path: scene.read('path', checks.string),
  });
};

/** What is the registries' to read, taken as it is. */
const asFound: Decoder<unknown> = (value) => ({ ok: true, value });

const text = checked(checks.string);
const decodeScenes = listDecoder(decodeBuildScene);
const decodePaths = recordDecoder(checks.assetId, text);
const decodeAssetSettings = recordDecoder(checks.assetId, decodeSettingsJson);
const decodeDocuments = recordDecoder(checks.assetKind, recordDecoder(checks.assetId, asFound));
const decodeBundles = recordDecoder(checks.assetKind, text);

/**
 * `build.json`'s structure, every field strict. With no registries: a setting,
 * an asset's settings and a document are the player's to read by its own
 * (`decodeProjectSettings`, `decodeAssetSettings`, `decodeLibraries`), as what
 * crosses the bridge is decoded at its shape first and by its kinds after.
 *
 * Another format first, and alone: a player beside another version's data is a
 * player copied over an old build, or a folder half uploaded, and one line per
 * field that has moved since would read as damage.
 */
export function decodeBuildManifest(value: unknown, path: DecodePath = []): Decoded<BuildManifest> {
  if (isRecord(value) && value['formatVersion'] !== BUILD_FORMAT_VERSION) {
    const message = `holds format ${shown(value['formatVersion'])} data beside a player that reads format ${BUILD_FORMAT_VERSION}: export the game again`;
    return { ok: false, diagnostics: [{ code: 'format.version', message, path: [...path, 'formatVersion'] }] };
  }
  const build = new RecordReader(value, path);
  return build.done({
    formatVersion: build.read('formatVersion', checks.number),
    title: build.read('title', checks.string),
    modules: build.read('modules', nullable(listOf(checks.string))),
    settings: build.decode('settings', decodeSettingsJson) ?? {},
    scenes: build.decode('scenes', decodeScenes) ?? [],
    assets: build.decode('assets', decodePaths) ?? {},
    assetSettings: build.decode('assetSettings', decodeAssetSettings) ?? {},
    libraries: build.decode('libraries', decodeDocuments) ?? {},
    bundles: build.decode('bundles', decodeBundles) ?? {},
  });
}
