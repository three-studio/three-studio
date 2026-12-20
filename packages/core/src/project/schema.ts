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
  listOf,
  nullable,
  oneOf,
  RecordReader,
  versionRefusal,
  type DecodePath,
  type Decoded,
  type RefusedFile,
} from '../decoded';
import { isSceneId, type SceneId } from '../ids';
import type { Vec3 } from '../scene/schema';
import type { Setting } from '../settings/setting';
import { noOverrides, type SettingsValues } from '../settings/values';
import { createDefaultLayer, decodeLayers, type CollisionLayer } from './layers';
import {
  physicsFixedRate,
  physicsGravity,
  physicsLayers,
  physicsMaxSubsteps,
  renderingAntialias,
  renderingBatching,
  renderingExposure,
  renderingForceWebGL,
  renderingMaxPixelRatio,
  renderingShadowMapSize,
  renderingShadows,
  scenesLoading,
} from './settings';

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
   * the Finder. `openProject` falls back to the first scene rather than
   * refusing, so one stale line here never costs a project.
   */
  startScene: SceneId;
  settings: ProjectSettings;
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
 * How the project behaves, as against what is in it.
 *
 * Unity and Unreal both keep this in the project and in version control, and
 * both make packaging one section of it rather than a thing of its own. Every
 * field here is read by something: a setting that does nothing is worse than a
 * setting that is missing, because it is a promise. `forceWebGL` sat here
 * unread from the day it was added.
 */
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

export interface ProjectSettings {
  /**
   * Scene **id** shown while another loads. `null` swaps straight over.
   *
   * A scene rather than a built-in overlay, because everything else here is
   * one: the bar, the logo and the Press Start are authored in the editor with
   * the same tools as a level. It loads first and the target loads behind it —
   * the classic Unity arrangement, which needs no additive loading at all.
   */
  loadingScene: SceneId | null;
  rendering: RenderingSettings;
  physics: PhysicsSettings;
  /** Named build configurations, keyed by id; see `BuildProfile`. */
  build: BuildProfiles;
}

export interface RenderingSettings {
  /**
   * Forces the WebGL2 backend. `WebGPURenderer` falls back on its own when
   * WebGPU is missing; forcing it is how you find out whether a rendering bug
   * belongs to the backend or to us.
   */
  forceWebGL: boolean;
  antialias: boolean;
  /** Cap on `devicePixelRatio`. The cheapest knob there is on a retina display. */
  maxPixelRatio: number;
  shadows: boolean;
  /** Per light. Square, powers of two; 4096 is four times the memory of 2048. */
  shadowMapSize: number;
  /** `toneMappingExposure`. */
  exposure: number;
  /**
   * Draw what a scene holds still as one `BatchedMesh` per material.
   *
   * A project setting rather than a flag each view sets for itself, and that is
   * the point of it being here: the editor viewport and the running game have to
   * answer this the same way, so they read one field and cannot hold two
   * answers. They used to hold two defaults instead — the viewport assigning
   * `true` to the binder, the game's runtime defaulting to `true` under a comment reading
   * "on for a running game, off in the editor". They agreed by accident, and the
   * comment described a divergence that would have been real the moment anyone
   * believed it.
   *
   * Worth agreeing about, because a batch is not only a draw call saved. It
   * gives up whole-object frustum culling, it gives up sorting, and it gives up
   * per-instance culling as well as soon as anything in the scene casts a shadow
   * — see `MeshBatcher`. All three are visible. A viewport that batches while
   * the game does not is a viewport showing something the game will not do.
   */
  batching: boolean;
}

export interface PhysicsSettings {
  gravity: Vec3;
  /**
   * Seconds per physics step. Smaller is more stable and more expensive, and
   * it is not the frame rate — the solver runs at this rate whatever the
   * display does.
   */
  fixedTimestep: number;
  /**
   * Ceiling on steps per frame. Without one, a frame that took a second asks
   * for sixty steps, which takes longer than a second, and the simulation
   * never catches up.
   */
  maxSubsteps: number;
  /**
   * Collision layers, in the order the matrix shows them: Default first,
   * sixteen at most. A collider names one by id, and two colliders meet when
   * their layers touch (`layersTouch`).
   */
  layers: CollisionLayer[];
}

export function createRenderingSettings(): RenderingSettings {
  return {
    forceWebGL: false,
    antialias: true,
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 2048,
    exposure: 1,
    batching: true,
  };
}

export function createPhysicsSettings(): PhysicsSettings {
  return {
    gravity: [0, -9.81, 0],
    fixedTimestep: 1 / 60,
    maxSubsteps: 5,
    layers: [createDefaultLayer()],
  };
}

/**
 * What an exported build can be produced for.
 *
 * One today. It is an enum rather than a boolean because both engines make the
 * target the axis everything else hangs off, and retrofitting that is painful:
 * Unity switches an active platform and re-imports assets for it, Unreal cooks
 * per target platform. `desktop` — the same player wrapped in Electron — is the
 * next plausible one, which is why this is not called `web`.
 */
export type BuildTargetId = 'web';

/**
 * A named, saved set of build options — Unity's Build Profiles rather than a
 * dialog filled in from scratch each time. Kept in the project so that what a
 * build contains is reviewable in a diff and identical on another machine.
 *
 * Where a build goes is not part of it. The output folder was a field here, and
 * it was an absolute path on the author's computer — their home folder, so
 * usually their name — carried by every copy of a shared project, and naming a
 * folder that is not there, or someone else's, on any other computer. The
 * editor keeps it in its own data, by project and by profile.
 */
export interface BuildProfile {
  name: string;
  target: BuildTargetId;
  /**
   * Scene **ids** to ship. The first is the entry point, as in Unity's Scenes
   * In Build. Empty means "the start scene only".
   */
  scenes: SceneId[];
  /**
   * Ship every asset in the project rather than only what the scenes reach.
   * Unreal's "cook everything"; useful when scripts load assets by name.
   */
  includeAllAssets: boolean;
  /** Window title and document title of the produced page. */
  title: string;
  /**
   * Where the build will be served from, or `''` for "relative to the page".
   *
   * Written into a `<base href>` on the exported page, so it governs everything
   * at once: the player bundle, the favicon, the JSON documents beside them,
   * every asset and the compiled script bundle are all resolved against the
   * document, and one tag moves all of them together.
   *
   * Empty is the default and leaves the page exactly as the template ships it,
   * which is right anywhere the address ends in a slash. A value is what fixes
   * the case it does not: served at `/games/demo` with no redirect to
   * `/games/demo/`, every relative URL resolves one level too high.
   */
  basePath: string;
}

export interface BuildProfiles {
  /** Profile id the export command uses when none is named. */
  active: string;
  profiles: Record<string, BuildProfile>;
}

export const DEFAULT_BUILD_PROFILE_ID = 'web';

export function createBuildProfiles(projectName: string): BuildProfiles {
  return {
    active: DEFAULT_BUILD_PROFILE_ID,
    profiles: {
      [DEFAULT_BUILD_PROFILE_ID]: {
        name: 'Web',
        target: 'web',
        scenes: [],
        includeAllAssets: false,
        title: projectName,
        basePath: '',
      },
    },
  };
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
 * Written by hand rather than as a schema: the settings are sections each with
 * a page of their own in Project Settings, and the profiles a record keyed by
 * id, which no field kind describes. Each section is read into a literal of its
 * interface, so a setting added to an interface and not read here does not
 * compile.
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
    settings: readSettings(file.record('settings')),
  });
}

function readSettings(settings: RecordReader): ProjectSettings {
  return {
    loadingScene: settings.read('loadingScene', nullable(checks.sceneId)),
    rendering: readRendering(settings.record('rendering')),
    physics: readPhysics(settings.record('physics')),
    build: readBuildProfiles(settings.record('build')),
  };
}

function readRendering(rendering: RecordReader): RenderingSettings {
  return {
    forceWebGL: rendering.read('forceWebGL', checks.boolean),
    antialias: rendering.read('antialias', checks.boolean),
    maxPixelRatio: rendering.read('maxPixelRatio', checks.number),
    shadows: rendering.read('shadows', checks.boolean),
    shadowMapSize: rendering.read('shadowMapSize', checks.number),
    exposure: rendering.read('exposure', checks.number),
    batching: rendering.read('batching', checks.boolean),
  };
}

function readPhysics(physics: RecordReader): PhysicsSettings {
  return {
    gravity: physics.read('gravity', checks.vec3),
    fixedTimestep: physics.read('fixedTimestep', checks.number),
    maxSubsteps: physics.read('maxSubsteps', checks.number),
    layers: physics.decode('layers', decodeLayers) ?? [],
  };
}

function readBuildProfiles(build: RecordReader): BuildProfiles {
  const active = build.read('active', checks.string);
  const profiles = build.record('profiles');
  const read: Record<string, BuildProfile> = {};
  for (const id of profiles.keys()) {
    const profile = profiles.record(id);
    read[id] = {
      name: profile.read('name', checks.string),
      target: profile.read('target', oneOf(['web'])),
      scenes: profile.read('scenes', listOf(checks.sceneId)),
      includeAllAssets: profile.read('includeAllAssets', checks.boolean),
      title: profile.read('title', checks.string),
      basePath: profile.read('basePath', checks.string),
    };
  }
  return { active, profiles: read };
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
    settings: {
      loadingScene: null,
      rendering: createRenderingSettings(),
      physics: createPhysicsSettings(),
      build: createBuildProfiles(''),
    },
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

/** The rendering section, read alone: what a launch carries. */
export function decodeRenderingSettings(value: unknown, path: DecodePath = []): Decoded<RenderingSettings> {
  const rendering = new RecordReader(value, path);
  return rendering.done(readRendering(rendering));
}

/** The physics section, read alone: what a launch carries. */
export function decodePhysicsSettings(value: unknown, path: DecodePath = []): Decoded<PhysicsSettings> {
  const physics = new RecordReader(value, path);
  return physics.done(readPhysics(physics));
}

/**
 * What a window asks to change of the project's settings: whole sections, each
 * read as `project.json` reads it, and only those it names. A key that is no
 * section is refused, as is a build table with no profile in it — an export
 * would have nothing to run, and no editor sends one.
 */
export function decodeSettingsPatch(value: unknown, path: DecodePath = []): Decoded<Partial<ProjectSettings>> {
  const patch = new RecordReader(value, path);
  return patch.done({
    ...(patch.has('loadingScene') ? { loadingScene: patch.read('loadingScene', nullable(checks.sceneId)) } : {}),
    ...(patch.has('rendering') ? { rendering: readRendering(patch.record('rendering')) } : {}),
    ...(patch.has('physics') ? { physics: readPhysics(patch.record('physics')) } : {}),
    ...(patch.has('build') ? { build: readBuildPatch(patch.record('build')) } : {}),
  });
}

function readBuildPatch(build: RecordReader): BuildProfiles {
  const read = readBuildProfiles(build);
  if (Object.keys(read.profiles).length === 0) {
    build.refuse('profiles', 'field.invalid', 'expected at least one profile, found none');
  }
  return read;
}

/**
 * The settings a project's sections hold, as the runtime reads them: by
 * handle. A bridge while `project.json` still holds sections; a value its
 * setting refuses is left at the default, as the sections were already
 * decoded where they were read.
 */
export function settingsOfSections(settings: Pick<ProjectSettings, 'loadingScene' | 'rendering' | 'physics'>): SettingsValues {
  const { loadingScene, rendering, physics } = settings;
  const pairs: readonly (readonly [Setting<unknown>, unknown])[] = [
    [scenesLoading, loadingScene],
    [renderingForceWebGL, rendering.forceWebGL],
    [renderingAntialias, rendering.antialias],
    [renderingMaxPixelRatio, rendering.maxPixelRatio],
    [renderingShadows, rendering.shadows],
    [renderingShadowMapSize, String(rendering.shadowMapSize)],
    [renderingExposure, rendering.exposure],
    [renderingBatching, rendering.batching],
    [physicsGravity, physics.gravity],
    [physicsFixedRate, String(Math.round(1 / physics.fixedTimestep))],
    [physicsMaxSubsteps, physics.maxSubsteps],
    [physicsLayers, physics.layers],
  ];
  return pairs.reduce((values, [setting, value]) => {
    const next = values.set(setting, value);
    return next.ok ? next.value : values;
  }, noOverrides());
}
