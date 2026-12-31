/**
 * On-disk project layout:
 *
 * ```
 * MyProject/
 *   project.json            this file
 *   .gitignore              keeps `.studio/` out of the author's repository
 *   scenes/main.scene.json  SceneDoc documents
 *   assets/                 one folder per directory in `assetKindInfo`
 *   .studio/                caches and build output — safe to delete
 * ```
 *
 * The folders are named there and not here on purpose: this block listed four
 * of them while the importers declared seven, and it also promised an
 * `assets/manifest.json` that nothing has ever written. Documentation of a
 * layout is the one place a reader goes for the truth, so what it can name it
 * points at instead.
 */
import { isRecord } from '../conform';
import { PROJECT_FORMAT_VERSION } from '../constants';
import {
  checks,
  decodeRefusedFile,
  listDecoder,
  nullable,
  RecordReader,
  versionRefusal,
  type DecodePath,
  type Decoded,
  type RefusedFile,
} from '../decoded';
import { isSceneId, type SceneId } from '../ids';
import { decodeSettingsJson, type SettingsJson } from '../settings/values';

/**
 * One scene of a project, as it was found on disk.
 *
 * Derived, never declared. Every `.scene.json` under `scenes/` **is** the list.
 * It used to be written into `project.json` as well, which made that file a
 * cache of a directory — and a cache that could go stale. A scene copied in the
 * Finder was invisible, a scene deleted there stopped the project from opening
 * at all, and two people each adding a scene collided in the same three lines
 * of JSON.
 *
 * The **id** is what everything else refers to — the start scene, the loading
 * scene, a build profile, the window's URL. It is the scene document's own
 * `SceneDoc.id`, so a scene carries its identity inside itself and a file that
 * is moved or restored from a backup is still recognisably the same scene.
 *
 * The **name** is `sceneName(path)`: the file name is what the scene is called.
 * Renaming therefore moves the file, which is the point — the Finder and the
 * editor can no longer disagree about what a scene is called. Nothing else
 * moves with it, because no reference is a name.
 */
export interface SceneEntry {
  id: SceneId;
  name: string;
  /** Relative to the project root, with `/` separators on every platform. */
  path: string;
  /**
   * Path of the file that already claims this id, when two files claim one.
   *
   * A real case now that a copy in the Finder is a scene: duplicating
   * `Boss.scene.json` there gives two files carrying the same `SceneDoc.id`.
   * The first by path order wins every lookup, and this says so on the other
   * one rather than dropping it from the list — a file that has vanished from
   * the editor is far harder to find than one shown with a reason beside it.
   */
  shadowedBy: string | null;
}

export interface ProjectFile {
  version: number;
  name: string;
  /**
   * Editor version that last wrote the project, for diagnostics.
   *
   * Read in Project Settings, and stamped by `writeProject` rather than only
   * at creation — a field naming the build that made a project two years ago
   * says nothing about the bytes in front of you when one turns up broken,
   * which is the entire job it has.
   */
  engineVersion: string;
  /**
   * Scene **id** the project opens on, and a build starts with.
   *
   * Not a promise that the scene is there: the file it names can be deleted in
   * the Finder. `Project.load` falls back to the first scene rather than
   * refusing, so one stale line here never costs a project.
   */
  startScene: SceneId;
  /**
   * How the project behaves, as against what is in it: the values of its
   * registered project settings that differ from their default, by id. Read
   * with the registries (`readSettings`) wherever they are — the main process
   * at open, an export, the player, each window —, so that an id no part of
   * this build registers is kept as found, and a value its setting refuses
   * refuses the project.
   */
  settings: SettingsJson;
}

/**
 * A project file and the scenes found beside it, read at the same moment.
 *
 * They travel together because the list is not in the file any more, and a
 * renderer cannot read a directory. Everything that hands a window a project
 * hands it the list too, so the two cannot come to disagree about which scenes
 * exist — which is precisely what `project.json` keeping its own copy allowed.
 */
export interface ProjectContents {
  project: ProjectFile;
  /** Every scene found on disk, ordered by path. */
  scenes: SceneEntry[];
  /**
   * Every file under `scenes/` that is not listed, ordered by path, and why: not
   * JSON, not an object, or with no id of its own. The editor names each when
   * the project opens.
   */
  refusedScenes: RefusedFile[];
}

/**
 * The scene with this id, or `undefined` when no file on disk claims it.
 *
 * The first by path order when two files do — see `SceneEntry.shadowedBy`.
 */
export function findScene(
  scenes: readonly SceneEntry[],
  id: SceneId,
): SceneEntry | undefined {
  return scenes.find((entry) => entry.id === id);
}

/**
 * Resolves what a script named, which may be an id or a name.
 *
 * Ids first: a script that wants to survive a rename can hold one, and a name
 * that happened to look like an id must not shadow the real thing. The editor
 * refuses to create two scenes under one name, but two folders under `scenes/`
 * can each hold a `Boss.scene.json`, so the second lookup takes the first by
 * path order for the same reason the first one does.
 */
export function resolveScene(
  scenes: readonly SceneEntry[],
  idOrName: string,
): SceneEntry | undefined {
  return (
    (isSceneId(idOrName) ? findScene(scenes, idOrName) : undefined) ??
    scenes.find((entry) => entry.name === idOrName)
  );
}

/**
 * A scene's name, as the editor and a script both refer to it:
 * `scenes/Level2.scene.json` is `Level2`.
 *
 * The one way a name is derived, and since the list of scenes is the directory
 * it is now the only way a scene has a name at all.
 *
 * Names rather than paths, because a path does not survive an export: a build
 * files every scene under its own id and carries the names beside them as an
 * alias table. A script saying `load('Level2')` has to mean the same thing in
 * the editor and in an exported game, and a path cannot. Unity addresses scenes
 * the same way, and for the same reason.
 */
export function sceneName(path: string): string {
  const file = path.split('/').at(-1) ?? path;
  return file.replace(/\.scene\.json$/i, '').replace(/\.json$/i, '');
}

/**
 * What `<base href>` will carry, or `''` when the page should get no tag.
 *
 * The trailing slash is not cosmetic: `/games/demo` resolves `assets/x.png` to
 * `/games/assets/x.png`, one level too high. It is added rather than demanded
 * of the author — Vite's own `base` enforces the same rule for the same reason.
 *
 * `.`, `./` and `''` all say "relative to the document", which is what the page
 * already does with no tag at all. They collapse to `''` so the output stays
 * byte for byte what it was before this field existed, and so the dialog can
 * show the author that the three are one thing.
 */
export function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '.' || trimmed === './') return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

/**
 * Why this base cannot be written, or `null` when it can.
 *
 * `?` and `#` are refused because normalizing would run straight through them:
 * `http://host/app?v=1` would become `http://host/app?v=1/`, a request for a
 * path that does not exist. Quotes, angle brackets and whitespace are refused
 * because the value ends up inside an HTML attribute — escaped, they would
 * produce a quietly broken URL instead of a message the author can read.
 */
export function basePathProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.includes('?') || trimmed.includes('#')) {
    return 'A base URL cannot carry a query or a fragment; it is a folder, not a request.';
  }
  if (/["'<>`\s]/.test(trimmed)) {
    return 'A base URL cannot contain spaces, quotes or angle brackets.';
  }
  return null;
}

/** What the launcher lists. Kept small so the recents file stays cheap to read. */
export interface ProjectSummary {
  name: string;
  /** Absolute path to the project directory; also its identity. */
  path: string;
  lastOpenedAt: number;
}

/** Everything the editor needs to show a project, in one round trip. */
export interface OpenProject extends ProjectContents {
  summary: ProjectSummary;
  /** Path of the loaded scene, relative to the project root. */
  scenePath: string;
  /** Id of the loaded scene — what the window and every reference use. */
  sceneId: SceneId;
  /** Serialized `SceneDoc`; the renderer parses it so `core` owns the format. */
  sceneJson: string;
}

export const PROJECT_FILE_NAME = 'project.json';

/** What to say of a scene `project.json` names, `how` it does: nothing of one the project has. */
export function missingScene(scenes: ReadonlySet<SceneId>, id: SceneId, how: string): readonly string[] {
  return scenes.has(id) ? [] : [`${PROJECT_FILE_NAME} names the scene ${id} ${how}, which is not in the project.`];
}
export const SCENES_DIR = 'scenes';
/**
 * What makes a file under `scenes/` a scene.
 *
 * Load-bearing in two directions: it is what discovery matches, and it is what
 * `sceneName` strips back off. A scene called `Boss` and the file `Boss.scene.json`
 * are one fact expressed twice, so they are built from one constant.
 */
export const SCENE_FILE_SUFFIX = '.scene.json';
export const ASSETS_DIR = 'assets';
export const CACHE_DIR = '.studio';

/**
 * `project.json`, decoded: every field the interfaces above name, of the kind
 * they name, and nothing else.
 *
 * The version first, and alone: a project of another format is refused in one
 * line, before anything else in it is read, so that an older project reads as
 * older and not as broken in thirty places. Nothing is filled in and nothing
 * converted — a setting added since the file was written is a field it lacks,
 * and the format's version moved with it.
 *
 * The settings are checked to be an object of JSON values and no more: what
 * each value is, is its registered setting's to say, and this runs where no
 * registries are — the preload, as the main hands a window a project. Whoever
 * holds the registries reads them (`readSettings`).
 */
export function decodeProjectFile(value: unknown, path: DecodePath = []): Decoded<ProjectFile> {
  if (isRecord(value) && value['version'] !== PROJECT_FORMAT_VERSION) {
    return versionRefusal(value['version'], PROJECT_FORMAT_VERSION, path);
  }
  const file = new RecordReader(value, path);
  return file.done({
    version: file.read('version', checks.number),
    name: file.read('name', checks.string),
    engineVersion: file.read('engineVersion', checks.string),
    startScene: file.read('startScene', checks.sceneId),
    settings: file.decode('settings', decodeSettingsJson) ?? {},
  });
}

// ------------------------------------------------------------- what crosses to a window

/*
 * What the host hands a window about a project, decoded where it arrives.
 *
 * The host and the window ship in one build, so a refusal here is a defect or
 * a script's doing, never an older format: strict as every decoder is, nothing
 * filled and nothing dropped. A scene stays text (`sceneJson`): it is decoded
 * with the registries, by the window that has them.
 */

/** A recent project, as the launcher lists it. */
export function decodeProjectSummary(value: unknown, path: DecodePath = []): Decoded<ProjectSummary> {
  const summary = new RecordReader(value, path);
  return summary.done({
    name: summary.read('name', checks.string),
    path: summary.read('path', checks.string),
    lastOpenedAt: summary.read('lastOpenedAt', checks.number),
  });
}

/** One scene found on disk. */
export function decodeSceneEntry(value: unknown, path: DecodePath = []): Decoded<SceneEntry> {
  const entry = new RecordReader(value, path);
  return entry.done({
    id: entry.read('id', checks.sceneId),
    name: entry.read('name', checks.string),
    path: entry.read('path', checks.string),
    shadowedBy: entry.read('shadowedBy', nullable(checks.string)),
  });
}

const decodeSceneEntries = listDecoder(decodeSceneEntry);
const decodeRefusedFiles = listDecoder(decodeRefusedFile);

/**
 * What a refused read answers in place of a project, so that the decoder can
 * write its result as one literal. Never kept: the refusal is what is answered.
 */
function refusedProjectFile(): ProjectFile {
  return {
    version: PROJECT_FORMAT_VERSION,
    name: '',
    engineVersion: '',
    startScene: checks.sceneId.standIn,
    settings: {},
  };
}

function readContents(contents: RecordReader): ProjectContents {
  return {
    project: contents.decode('project', decodeProjectFile) ?? refusedProjectFile(),
    scenes: contents.decode('scenes', decodeSceneEntries) ?? [],
    refusedScenes: contents.decode('refusedScenes', decodeRefusedFiles) ?? [],
  };
}

/** A project file and the scenes found beside it. */
export function decodeProjectContents(value: unknown, path: DecodePath = []): Decoded<ProjectContents> {
  const contents = new RecordReader(value, path);
  return contents.done(readContents(contents));
}

/** A project opened in a window, its scene as text. */
export function decodeOpenProject(value: unknown, path: DecodePath = []): Decoded<OpenProject> {
  const open = new RecordReader(value, path);
  return open.done({
    ...readContents(open),
    summary: open.decode('summary', decodeProjectSummary) ?? { name: '', path: '', lastOpenedAt: 0 },
    scenePath: open.read('scenePath', checks.string),
    sceneId: open.read('sceneId', checks.sceneId),
    sceneJson: open.read('sceneJson', checks.string),
  });
}
