import type { PhysicsMaterialDef } from '../scene/physicsMaterial';
import type { AssetId, SceneId } from '../ids';
import { ASSETS_DIR } from '../project/schema';
import type { SettingsJson } from '../settings/values';
import type { MaterialDef } from '../scene/schema';
import { isRecord } from '../conform';
import {
  checks,
  decodeRefusedFile,
  invalid,
  jsonObject,
  listDecoder,
  listOf,
  nullable,
  RecordReader,
  shown,
  type DecodePath,
  type Decoded,
  type JsonObject,
  type RefusedFile,
} from '../decoded';
import type { AssetKind, AssetKindId, AssetSettings } from './kind';
import type { AssetKindDefinition } from './kindDefinition';
import type { TextureEncoding } from './kinds';

export type { AssetKind, AssetKindId, AssetKinds, AssetSettings } from './kind';

export const MATERIAL_ASSET_VERSION = 1;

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
 * And `physicsMaterials` carries the physics materials a shipped scene links
 * to, by asset id: a player of 7 dropped beside this data would build every
 * linked collider with its own values.
 *
 * And `settings` carries the project's settings as `project.json` holds them —
 * overrides by id, read by the player with its registries — in place of
 * `rendering`, `physics` and `loadingScene`: a setting added later rides in it
 * with no format moving.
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
  id: SceneId;
  /**
   * What the author called it: what a script may name it by, and what
   * `scenes.current` answers in the build as it does in Play. An alias, never
   * an address — the first scene under a name keeps it.
   */
  name: string;
  /** Where the scene is, relative to `build.json`. */
  path: string;
}

/**
 * `build.json` — everything the player needs before the first frame except the
 * entry scene and the compiled scripts.
 *
 * Declared here rather than at either end, for the reason `ScriptBuildResult`
 * is declared in `bridge.ts`: it crosses a boundary neither side can import
 * across. The exporter writes it from the main process and the player reads it
 * in a browser, and it used to be stated three times — written from an
 * unannotated literal, read back through an interface kept by hand, and
 * restated in part a third time for the entry scene. That is exactly how the
 * script build result lost a field on one side.
 *
 * **Every field is required, and none is ever kept for an older reader.** That
 * is the opposite of the rule for everything else this editor persists, and
 * deliberately: a project file, a scene or a sidecar is read years later by a
 * newer editor, so it gains fields and never loses them. This file is only
 * ever read by the player copied beside it in the same export, so a field it
 * no longer needs is simply gone, and a player meeting another format says so
 * instead of guessing. `files.json`, which tools outside this repository read,
 * keeps the rule.
 *
 * **Every path in it is relative to `build.json` itself**, so the player has
 * one way to resolve them and the device server can serve the same layout.
 */
export interface BuildManifest {
  formatVersion: number;
  title: string;
  /**
   * The project's settings, as `project.json` holds them: overrides by id. The
   * loading scene is the build's — `null` when its scene does not ship — and a
   * device's launch options are laid over it as it is served.
   */
  settings: SettingsJson;
  /**
   * Every scene in the build, entry point first; the rest ship for a script to
   * load later. A reference is an id, never a name and never a path — the path
   * is where the file is, and the name is what an author reads.
   */
  scenes: BuildScene[];
  /** Asset id → path, so nothing in a scene is a file name. */
  assets: Record<string, string>;
  /**
   * The shared materials a shipped scene links to, by asset id. Only the ones
   * something references — an unused material asset is no more part of a build
   * than an unused texture is.
   */
  materials: Record<string, MaterialDef>;
  /**
   * The physics materials a shipped scene's colliders link to, by asset id, and
   * only those, as for the materials.
   */
  physicsMaterials: Record<string, PhysicsMaterialDef>;
  /**
   * The prefabs a shipped scene instances, by asset id, expanded before the
   * world sees the scene.
   *
   * Each one is the JSON of its document, as a file holds it. A document keeps
   * its entities in a Map, which a manifest cannot say, so a declaration of
   * `PrefabDoc` here would claim a record to be one: the player reads each
   * through `prefabsFromJson`.
   */
  prefabs: Readonly<Record<string, unknown>>;
  /**
   * Images whose file name does not say how they store light.
   *
   * Ultra HDR and nothing else today: it is a `.jpg`, and without this the
   * player decodes it as an ordinary photograph — perfectly, and with every
   * stop above white gone.
   */
  textureEncodings: Record<string, TextureEncoding>;
  /**
   * What each asset was imported with. The sidecars stay in the project, so
   * without this a model imported at ×0.01 would ship at its file's own scale.
   * JSON, as the bridge carries them: the player reads each by its kind with
   * its registries.
   */
  assetSettings: Record<string, AssetSettingsJson>;
  /**
   * The compiled behaviour bundle, or `null` when the project has none.
   *
   * Named here rather than probed for. A static server that answers 404s with
   * its index page — which many do — returns 200 and HTML for a file that is
   * not there, so asking the server whether the bundle exists is not a question
   * that can be answered reliably.
   */
  scripts: string | null;
}

/**
 * On-disk shape of a preset material, `assets/materials/<name>.material.json`.
 *
 * The parameters are the same `MaterialDef` a mesh carries inline, which is
 * what makes extraction a move rather than a conversion: saving an embedded
 * material as an asset writes exactly what was already there.
 */
export interface MaterialAssetFile {
  version: number;
  material: MaterialDef;
}

/**
 * Shape of `assets/physics-materials/<name>.physics-material.json`.
 *
 * A file of a later version is left out, and the colliders that link it play
 * with their own values: a newer build may have given the material something
 * this one would drop.
 */
export const PHYSICS_MATERIAL_ASSET_VERSION = 1;

/**
 * A physics material on disk: the same `PhysicsMaterialDef` a collider embeds,
 * so saving a collider's own values as an asset is a move, as it is for a mesh.
 */
export interface PhysicsMaterialAssetFile {
  version: number;
  material: PhysicsMaterialDef;
}

/**
 * `assets/**\/*.meta.json`.
 *
 * 2 — a texture carries its `encoding`. The extension cannot answer it: an
 * Ultra HDR image is a `.jpg`, and only its gainmap metadata tells it from a
 * photograph. Sniffed from the bytes when the sidecar is written, so nothing
 * downstream has to read the file to find out what loader it needs.
 *
 * 3 — the import dialog's settings: a model's format and its own fields, a
 * texture's `generateMipmaps` and `anisotropy`.
 *
 * 4 — `kindVersion`, the version of the kind its settings were written by, and
 * the settings decoded by their kind's schema, strictly: a sidecar of another
 * version, of another kind version, or with a field its kind refuses is not
 * read, filled nor upgraded, and is left as found. A model's format is a union
 * under `format`, its own fields in it; a clip's length, channels and rate are
 * one field, `facts`.
 */
export const ASSET_META_VERSION = 4;
/** Sidecar written next to every asset: `tree.glb` -> `tree.glb.meta.json`. */
export const ASSET_META_SUFFIX = '.meta.json';

/**
 * The `.meta.json` sidecar, and the source of truth for an asset's identity.
 *
 * Modelled on Unity's `.meta` files rather than a central manifest, which buys
 * three things a manifest cannot:
 *
 *   * Moving or renaming a file in Finder breaks nothing — the id travels with
 *     the file, and scenes only ever reference ids.
 *   * The sidecar is versioned alongside its asset in git, so importing on two
 *     branches does not conflict in one shared file.
 *   * Dropping files straight into `assets/` outside the editor works: the
 *     scan adopts them and writes their sidecar.
 */
export interface AssetMeta {
  version: number;
  id: AssetId;
  kind: AssetKind;
  /** The version of `kind` its settings were written by. */
  kindVersion: number;
  importedAt: number;
  /** SHA-256 of the file at import, for duplicate detection. */
  hash: string;
  settings: AssetSettings;
}

/** An asset as the editor sees it: its sidecar plus facts about the file. */
export interface AssetEntry {
  id: AssetId;
  /** File name without extension. */
  name: string;
  kind: AssetKind;
  /** Path relative to the project root, always with forward slashes. */
  path: string;
  /** Containing directory relative to `assets/`; `''` at the top level. */
  folder: string;
  sizeBytes: number;
  modifiedAt: number;
  importedAt: number;
  hash: string;
  settings: AssetSettings;
  /**
   * A scaled copy to load **instead of** `path`, or `null` for "load the
   * source".
   *
   * Derived, and it lives on the entry rather than being worked out by each
   * consumer because only the main process can see the disk: the editor and an
   * exported build both turn an asset into a URL, and neither can stat a file.
   *
   * `null` is the ordinary answer. Most assets are already small enough, and a
   * scaled copy that is the same size as its source would double the project on
   * disk for nothing.
   */
  importedPath: string | null;
}

/**
 * A rebuilt view of the asset tree. Derived from the sidecars by scanning, so
 * it is a cache — never the authority, and safe to delete.
 */
export interface AssetManifest {
  version: number;
  assets: AssetEntry[];
  /** Every folder under `assets/`, relative to it, for the folder tree. */
  folders: string[];
  /**
   * The sidecars this build refused, each with why: their assets are not
   * listed, and the files are left as found for the window to name at open.
   */
  refused: RefusedFile[];
}

export const ASSET_MANIFEST_VERSION = 1;

/**
 * What one mutation did to the asset tree, so the manifest can follow without
 * being rebuilt.
 *
 * The manifest used to be re-derived by a full scan after every mutation — from
 * fourteen call sites — and that cost 196 ms on a project of three thousand
 * assets: 130 ms of walking and stat-ing, plus a 1.2 MB manifest crossing the
 * process boundary. For a rename that touched one file.
 *
 * **The main process is the only side that can describe the change**, which is
 * why it says it rather than the renderer working it out. Deleting a model takes
 * the companion files named *inside* it; moving one carries them along and then
 * prunes whatever folders it emptied. A renderer that tried to predict either
 * would be a second copy of rules that live on disk.
 *
 * Asset paths are relative to the project root, folders to `assets/` — the same
 * two frames `AssetEntry.path` and `AssetEntry.folder` use, so applying a change
 * is a substitution and never a recomputation.
 */
export interface AssetChange {
  /** Files that moved and kept their identity: the sidecar travels with them. */
  moved: readonly { from: string; to: string }[];
  /** Files that are gone, companions included. */
  removed: readonly string[];
  addedFolders: readonly string[];
  removedFolders: readonly string[];
}

export function emptyAssetChange(): AssetChange {
  return { moved: [], removed: [], addedFolders: [], removedFolders: [] };
}

/**
 * The manifest as it stands after a change, without touching the disk.
 *
 * Order is preserved — the scan returns assets in walk order and the panel sorts
 * for itself, so a moved entry stays where it was rather than jumping to the end
 * of the list under the reader's cursor.
 *
 * A `from` naming an asset the manifest does not hold is ignored rather than
 * inserted: the manifest is a cache of the disk, and inventing an entry out of a
 * path would be inventing an id, a hash and a size with it.
 */
export function applyAssetChange(manifest: AssetManifest, change: AssetChange): AssetManifest {
  const gone = new Set(change.removed);
  const destination = new Map(change.moved.map((move) => [move.from, move.to]));

  const assets = manifest.assets
    .filter((asset) => !gone.has(asset.path))
    .map((asset) => {
      const to = destination.get(asset.path);
      if (to === undefined) return asset;
      return { ...asset, path: to, folder: folderOf(to) };
    });

  const removedFolders = new Set(change.removedFolders);
  const folders = [
    ...manifest.folders.filter((folder) => !removedFolders.has(folder)),
    ...change.addedFolders.filter((folder) => !manifest.folders.includes(folder)),
  ].sort();

  return { ...manifest, assets, folders };
}

/** The `folder` an asset at this project-relative path belongs to. */
function folderOf(path: string): string {
  const inside = path.startsWith(`${ASSETS_DIR}/`) ? path.slice(ASSETS_DIR.length + 1) : path;
  const cut = inside.lastIndexOf('/');
  return cut === -1 ? '' : inside.slice(0, cut);
}

/**
 * Outcome of an import.
 *
 * `duplicates` and `unsupported` are all but empty now that a session answers
 * both before anything is written: the dialog shows an identical file as a
 * conflict on its row and an unimportable one as a row that cannot be ticked,
 * so by the time a commit runs the author has already decided. They stay
 * because a commit can still be handed a plan naming a file its session never
 * staged — a dialog left open across a project change — and saying so is better
 * than importing nothing without a word.
 */
export interface AssetImportResult {
  imported: AssetEntry[];
  /** An identical file is already in the project. */
  duplicates: { fileName: string; existingPath: string }[];
  /** No importer claims that extension. */
  unsupported: string[];
}

/** True for material assets authored as a TSL module rather than a preset. */
export function isTslMaterial(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.material.ts') || lower.endsWith('.material.js');
}

/**
 * What an `<img>` can decode, which is not the same as what we can import.
 *
 * Radiance, OpenEXR and KTX2 are texture assets like any other and go through
 * their own loaders at render time. No browser decodes them, so a preview built
 * for one is not a wrong image but a broken one — and a broken tile reads as a
 * failed import rather than as a file the editor simply cannot draw small.
 *
 * An allow list rather than a deny list: a format an importer claims
 * because some loader handles it is not thereby something an `<img>` handles,
 * and the failure of guessing the other way round is silent.
 *
 * It listed `gif` and `avif` too, and both were unreachable: nothing imports
 * either, so no asset ever has that extension *and* the `texture` kind this
 * checks first. An allow list may be smaller than what the browser can decode;
 * it may not name things the project cannot contain, or it stops saying which
 * of the two it is.
 */
const PREVIEWABLE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp'];

export function hasImagePreview(asset: { kind: AssetKind; path: string }): boolean {
  if (asset.kind !== 'texture') return false;
  const extension = asset.path.toLowerCase().split('.').pop();
  return extension !== undefined && PREVIEWABLE_EXTENSIONS.includes(extension);
}

export function emptyManifest(): AssetManifest {
  return { version: ASSET_MANIFEST_VERSION, assets: [], folders: [], refused: [] };
}

// ------------------------------------------------------------- what crosses to a window

/*
 * What the host hands a window about the project's assets, decoded where it
 * arrives: strict, nothing filled, nothing dropped. The host and the window ship
 * in one build, so a refusal is a defect or a script's doing.
 */

/**
 * An asset's settings as the bridge carries them: an object of JSON values.
 * Only a kind's definition can read them, and the preload activates nothing,
 * so they are decoded by their kind at the end that holds the registries
 * (`readAssetManifest`), and a module's kind crosses as the kernel's do.
 */
export type AssetSettingsJson = JsonObject;

/** An asset of the manifest as the bridge carries it: its kind an id, its settings JSON. */
export type AssetEntryJson = Omit<AssetEntry, 'kind' | 'settings'> & { kind: AssetKindId; settings: AssetSettingsJson };

/** The manifest as the bridge carries it; `readAssetManifest` reads it where the registries are. */
export type AssetManifestJson = Omit<AssetManifest, 'assets'> & { assets: AssetEntryJson[] };

/** An import's outcome as the bridge carries it. */
export type AssetImportResultJson = Omit<AssetImportResult, 'imported'> & { imported: AssetEntryJson[] };

const decodeSettingsJson = jsonObject('an object of settings');

/** One asset of the manifest, its settings left for its kind. */
export function decodeAssetEntryJson(value: unknown, path: DecodePath = []): Decoded<AssetEntryJson> {
  const entry = new RecordReader(value, path);
  return entry.done({
    id: entry.read('id', checks.assetId),
    name: entry.read('name', checks.string),
    kind: entry.read('kind', checks.assetKind),
    path: entry.read('path', checks.string),
    folder: entry.read('folder', checks.string),
    sizeBytes: entry.read('sizeBytes', checks.number),
    modifiedAt: entry.read('modifiedAt', checks.number),
    importedAt: entry.read('importedAt', checks.number),
    hash: entry.read('hash', checks.string),
    settings: entry.decode('settings', decodeSettingsJson) ?? {},
    importedPath: entry.read('importedPath', nullable(checks.string)),
  });
}

/** Settings decoded by `definition`, or one fault at `kind` when there is none. */
export function decodeByKind(
  definition: AssetKindDefinition | undefined,
  expected: string,
  value: unknown,
  path: DecodePath,
): Decoded<AssetSettings> {
  if (!isRecord(value)) return { ok: false, diagnostics: [invalid(path, 'an object', value)] };
  if (definition === undefined) {
    return { ok: false, diagnostics: [{ code: 'variant.unknown', message: `expected ${expected}, found ${shown(value['kind'])}`, path: [...path, 'kind'] }] };
  }
  return definition.decode(value, path);
}

const decodeAssetEntries = listDecoder(decodeAssetEntryJson);
const strings = listOf(checks.string);
const decodeRefusedFiles = listDecoder(decodeRefusedFile);

/** Every asset of the project, its folders and the sidecars refused, as a window receives them. */
export function decodeAssetManifestJson(value: unknown, path: DecodePath = []): Decoded<AssetManifestJson> {
  const manifest = new RecordReader(value, path);
  return manifest.done({
    version: manifest.read('version', checks.number),
    assets: manifest.decode('assets', decodeAssetEntries) ?? [],
    folders: manifest.read('folders', strings),
    refused: manifest.decode('refused', decodeRefusedFiles) ?? [],
  });
}

function decodeMove(value: unknown, path: DecodePath): Decoded<{ from: string; to: string }> {
  const move = new RecordReader(value, path);
  return move.done({ from: move.read('from', checks.string), to: move.read('to', checks.string) });
}

const decodeMoves = listDecoder(decodeMove);

/** What a change to the asset folder did, as the window applies it to its manifest. */
export function decodeAssetChange(value: unknown, path: DecodePath = []): Decoded<AssetChange> {
  const change = new RecordReader(value, path);
  return change.done({
    moved: change.decode('moved', decodeMoves) ?? [],
    removed: change.read('removed', strings),
    addedFolders: change.read('addedFolders', strings),
    removedFolders: change.read('removedFolders', strings),
  });
}

function decodeDuplicate(value: unknown, path: DecodePath): Decoded<{ fileName: string; existingPath: string }> {
  const duplicate = new RecordReader(value, path);
  return duplicate.done({
    fileName: duplicate.read('fileName', checks.string),
    existingPath: duplicate.read('existingPath', checks.string),
  });
}

const decodeDuplicates = listDecoder(decodeDuplicate);

/** What an import wrote, skipped as a duplicate, and could not read. */
export function decodeAssetImportResult(value: unknown, path: DecodePath = []): Decoded<AssetImportResultJson> {
  const result = new RecordReader(value, path);
  return result.done({
    imported: result.decode('imported', decodeAssetEntries) ?? [],
    duplicates: result.decode('duplicates', decodeDuplicates) ?? [],
    unsupported: result.read('unsupported', strings),
  });
}
