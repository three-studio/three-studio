import { readFile, readdir } from 'node:fs/promises';
import {
  BUILD_LAYOUT,
  collectSceneAssets,
  findScene,
  unknownComponentTypes,
  basePathProblem,
  buildActiveProfile,
  buildProfiles,
  decodeScene,
  formatDiagnostics,
  jsonOf,
  materialKind,
  normalizeBasePath,
  physicsMaterialKind,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  unwrap,
  withSetting,
  type AssetEntry,
  type AssetId,
  type BuildProfile,
  type CoreRegistries,
  type SceneDoc,
  type SceneEntry,
  type SceneId,
  type SettingsValues,
} from '@three-studio/core';
import type { ExportProgress, ExportResult } from '@three-studio/host-api';
import { resolveInside } from '../paths';
import { projectSettings, readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { AssetError } from '../assets/assetFiles';
import { readLibrary } from '../assets/assetLibraries';
import { scanAssets } from '../assets/assetScan';
import { findTemplate } from './prebuilt';
import { sizeOf } from './buildFiles';
import { BuildPlan } from './buildPlan';
import { assembleManifest } from './manifest';
import { BUILD_ROOTS, claimOutputFolder } from './outputFolder';
import { planAssets } from './steps/assets';
import { planPlayer } from './steps/player';
import { planScenes } from './steps/scenes';
import { planScripts } from './steps/scripts';
import { writeBuild } from './writeBuild';

/*
 * `ExportProgress` and `ExportResult` come from core rather than being declared
 * again here. The same pair was declared twice for `ScriptBuildResult` earlier
 * and drifted the moment one side gained a field.
 */

/**
 * The profile an export will run, and the folder it will write into.
 *
 * The active one, and only the active one. The caller used to be able to name
 * a different profile, and nothing has passed that argument since the Package
 * dialog started saving `active` before asking for the export — which it does
 * because a build has to be reproducible from what is on disk. An override
 * would be the dialog's copy of the choice quietly beating the file's.
 *
 * The folder is this computer's, by profile id (`outputFoldersFile.ts`): a
 * path on the author's disk does not belong in a project that gets shared.
 *
 * Both refusals are the ones a person can act on: an `active` no profile
 * answers to is a stale project file or a profile someone deleted in another
 * window, and a profile with no output folder is the ordinary state of a new
 * one, or of a project just opened on another computer — the message names
 * the panel where it is chosen.
 *
 * Here rather than in the IPC handler that used to hold it, because the whole
 * of it is a decision about the build settings and nothing about Electron. See the
 * note on `searchRoots` below: this module has kept out of electron's way from
 * the start, and this is the same argument one step earlier.
 */
export function requireBuildProfile(
  settings: SettingsValues,
  outputDirs: Readonly<Record<string, string>>,
): { profile: BuildProfile; outputDir: string } {
  const id = settings.get(buildActiveProfile);
  const profile = settings.get(buildProfiles).find((candidate) => candidate.id === id);
  if (!profile) throw new Error(`No build profile "${id}".`);

  const outputDir = outputDirs[id];
  if (!outputDir) {
    throw new Error(`"${profile.name}" has no output folder. Choose one in Package.`);
  }
  return { profile, outputDir };
}

/**
 * Writes a self-contained web build from a build profile.
 *
 * The player itself is prebuilt (`apps/web-template`), so exporting copies it
 * and adds what the profile asks for: the scenes, the assets they reference,
 * the materials they link to, and the compiled scripts. No bundler runs here —
 * an export should not depend on a toolchain being installed next to the app.
 *
 * **Planned, then written.** Every file is decided, read and hashed first, and
 * nothing in the output folder changes until all of it has worked: a script
 * that does not compile, a scene that cannot be read or a name a build cannot
 * hold is found while the folder still holds the previous build, whole.
 */
export async function exportBuild(
  registries: CoreRegistries,
  projectPath: string,
  profile: BuildProfile,
  outputDir: string,
  /**
   * Where to look for the prebuilt player. Passed in rather than read from
   * `app`, so this module stays free of electron and can be tested as the file
   * operation it is.
   */
  searchRoots: readonly string[] = [],
  onProgress: (progress: ExportProgress) => void = () => {},
): Promise<ExportResult> {
  const report = (fraction: number, step: string) => onProgress({ fraction, step });
  report(0, 'Locating the player');
  // Read, not assumed. Adding a target to the union without a branch here is
  // a compile error rather than a profile that silently produces a web build.
  switch (profile.target) {
    case 'web':
      break;
    default: {
      const unreachable: never = profile.target;
      throw new AssetError(`No exporter for target "${String(unreachable)}".`);
    }
  }

  // Before anything is written: a base that cannot be expressed is a typo in
  // the profile, and finding out after the assets have been copied costs the
  // author a whole export to learn one line.
  const problem = basePathProblem(profile.basePath);
  if (problem) throw new AssetError(problem);
  const base = normalizeBasePath(profile.basePath);

  const template = await findTemplate(searchRoots);
  // The player's own names have to be the layout's, or the export would ship
  // what it does not own — a player built before format 7 still has `_studio/`.
  const playerNames: readonly string[] = [BUILD_LAYOUT.page, BUILD_LAYOUT.icon, BUILD_LAYOUT.player];
  const unknown = (await readdir(template)).filter(
    (name) => !name.startsWith('.') && !playerNames.includes(name),
  );
  if (unknown.length > 0) {
    throw new AssetError(
      `The web player holds ${unknown.join(', ')}, which a build has no place for. ` +
        'Rebuild it: `npm run build:web`.',
    );
  }
  const roots = BUILD_ROOTS;

  // Before anything is read or written, and after the two refusals above that
  // need no folder at all: a folder the export must not touch is the author's
  // to fix, and finding out once the copy has started is too late.
  const release = await claimOutputFolder(outputDir, projectPath, roots);
  try {
    const plan = new BuildPlan(new Set(roots));
    const planned = await planExport(registries, plan, projectPath, profile, template, base, report);

    report(0.8, 'Writing the build');
    await writeBuild(plan, outputDir, roots, (fraction) =>
      report(0.8 + 0.2 * fraction, 'Writing the build'),
    );

    report(1, 'Done');
    return {
      outputDir,
      ...planned,
      // Off the plan rather than counted along the way: the sizes are already
      // there, and a second tally is a second thing to keep in step.
      size: sizeOf(registries, plan.files()),
    };
  } finally {
    release();
  }
}

/** Everything the export decides, read and hashed, with nothing written. */
async function planExport(
  registries: CoreRegistries,
  plan: BuildPlan,
  projectPath: string,
  profile: BuildProfile,
  template: string,
  base: string,
  report: (fraction: number, step: string) => void,
): Promise<Omit<ExportResult, 'outputDir' | 'size'>> {
  const warnings: string[] = [];

  report(0.05, 'Reading the project');
  const project = await readProject(projectPath);
  const settings = projectSettings(registries, projectPath, project);
  const { scenes: known } = await discoverScenes(projectPath);
  // An empty list means the start scene, so a project that never opened the
  // build settings still exports something sensible. Ids, as everything that
  // refers to a scene is.
  const sceneIds = profile.scenes.length > 0 ? profile.scenes : [project.startScene];

  const read = async (entry: SceneEntry): Promise<SceneDoc> => {
    try {
      return unwrap(decodeScene(registries, await readFile(resolveInside(projectPath, entry.path), 'utf8')), entry.path);
    } catch (cause) {
      throw new AssetError(`Scene "${entry.name}" could not be read: ${describe(cause)}`);
    }
  };

  const scenes: { entry: SceneEntry; scene: SceneDoc }[] = [];
  for (const id of sceneIds) {
    const entry = findScene(known, id);
    if (!entry) {
      // A warning, not a refusal. A profile is written once and the scenes it
      // names live in the Finder, where one can be deleted or moved out months
      // later; refusing the whole export for that means the author cannot ship
      // the eleven levels that are still there. Loud, and it does not stop the
      // build — the same trade the missing-asset warning below already makes.
      warnings.push(`This profile ships a scene the project no longer has (${id}).`);
      continue;
    }
    scenes.push({ entry, scene: await read(entry) });
  }
  // None of them resolved, which is not a build. The player loads the first
  // scene in the manifest before anything else, and a manifest naming none is a
  // black page rather than a message.
  if (scenes.length === 0) {
    throw new AssetError('This profile ships no scene this project still has.');
  }

  /*
   * The loading scene ships with the build, listed in the profile or not.
   *
   * It is part of the project's settings, not of the profile's scenes, and it
   * used to be named in the manifest without being shipped: the player then
   * reported, at every scene change, a loading scene it could not read. Last in
   * the list, so it is never mistaken for the entry. A loading scene the
   * project no longer has is said once, here, and the build has none.
   */
  let loadingScene: SceneId | null = null;
  const wanted = settings.get(scenesLoading);
  if (wanted !== null) {
    const entry = findScene(known, wanted);
    if (!entry) {
      warnings.push(`The loading scene (${wanted}) is not in the project any more, so this build has none.`);
    } else {
      loadingScene = entry.id;
      if (!scenes.some((shipped) => shipped.entry.id === entry.id)) {
        scenes.push({ entry, scene: await read(entry) });
      }
    }
  }

  /*
   * The persistent scenes ship with every profile, ticked or not: the game
   * loads them beside every level, and a build without one would say at its
   * start that it could not read it. After the profile's scenes and the loading
   * scene, so that none is ever taken for the entry; their assets go with them,
   * as every shipped scene's do. One the project no longer has is said, and the
   * build runs without it.
   */
  const persistent: SceneId[] = [];
  for (const wanted of new Set(settings.get(scenesPersistent))) {
    const entry = findScene(known, wanted);
    if (!entry) {
      warnings.push(`The persistent scene (${wanted}) is not in the project any more, so this build runs without it.`);
      continue;
    }
    persistent.push(entry.id);
    if (!scenes.some((shipped) => shipped.entry.id === entry.id)) scenes.push({ entry, scene: await read(entry) });
  }
  const entryScene = scenes[0]?.entry;
  if (entryScene !== undefined && persistent.includes(entryScene.id)) {
    warnings.push(
      `The entry scene "${entryScene.name}" is persistent: this build runs it as the active scene, and its first switch replaces it.`,
    );
  }

  report(0.15, 'Scanning assets');
  const manifest = await scanAssets(registries, projectPath);
  // Off that manifest rather than each scanning for itself. Three concurrent
  // walks of `assets/` was already two too many, and since a scan writes the
  // sidecars it finds missing or out of date, they also raced: a reader
  // catching a half-written one adopts the asset under a fresh id, and the
  // export ships a scene pointing at an id no longer on disk.
  const [{ documents: materials }, { documents: physicsMaterials }, { documents: prefabs, refused: refusedPrefabs }] =
    await Promise.all([
      readLibrary(registries, projectPath, materialKind, manifest),
      readLibrary(registries, projectPath, physicsMaterialKind, manifest),
      readLibrary(registries, projectPath, prefabKind, manifest),
    ]);
  const byId = new Map(manifest.assets.map((asset) => [asset.id, asset]));

  report(0.2, 'Reading the player');
  // The profile's title, or the project's name when it has none: a tab saying
  // nothing is worse than one saying what the folder is called.
  const title = profile.title.trim() || project.name;
  await planPlayer(plan, template, { base, title });
  // Any absolute base, `//host/` included. The exporter does not know which
  // origin the page will be served from, so it cannot tell whether this is a
  // different one — hence a conditional sentence rather than a verdict.
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(base)) {
    warnings.push(
      `This build is based at ${base}. If the page is served from a different origin, that ` +
        `server has to send Access-Control-Allow-Origin for everything under ${BUILD_LAYOUT.game}/ ` +
        `— without it the page loads and stays black.`,
    );
  }

  // Unreal's "cook everything in the project" against cooking only what is
  // reached: a script can load an asset from code, which no walk can see. What
  // a script was handed in the inspector the walk does see, given the
  // project's ids to tell an asset from a sentence.
  // Sorted, so the plan and the manifest come out the same on every machine.
  const knownAssets = new Set(manifest.assets.map((asset) => asset.id));
  const referenced = [
    ...(profile.includeAllAssets
      ? knownAssets
      : union(
          scenes.map(({ scene }) => collectSceneAssets(registries, scene, materials, prefabs, knownAssets)),
        )),
  ].sort();

  const shippable: AssetEntry[] = [];
  for (const id of referenced) {
    const entry = byId.get(id);
    if (!entry) {
      warnings.push(`Asset ${id} is referenced by a scene but is not in the project.`);
      continue;
    }
    // Scripts ship compiled, not as source: the build has no TypeScript in it.
    if (entry.kind !== 'script') shippable.push(entry);
  }
  const assets = await planAssets(registries, plan, projectPath, shippable, (done, total) =>
    report(0.25 + 0.4 * (done / Math.max(total, 1)), 'Reading assets'),
  );
  warnings.push(...assets.warnings);

  // A prefab this build refuses ships nowhere: the instances of one the build
  // names are empty in it, as they are in the editor, which says so as it says
  // an unknown type below is not followed.
  for (const [id, file] of refusedPrefabs) {
    if (referenced.includes(id)) {
      warnings.push(formatDiagnostics(`Prefab ${file.path} could not be read, and its instances are empty in this build:`, file.diagnostics));
    }
  }

  // A plugin's component, or a newer editor's: kept as found, and opaque. What
  // it needs cannot ship, and a scene that works in the editor holding the
  // plugin should not fail in silence everywhere else.
  const shippedPrefabs = pick(prefabs, referenced);
  for (const [label, host] of [
    ...scenes.map(({ entry, scene }) => [`Scene "${entry.name}"`, scene] as const),
    ...[...shippedPrefabs].map(([id, prefab]) => [`Prefab ${id}`, prefab] as const),
  ]) {
    const unknown = unknownComponentTypes(host);
    if (unknown.length > 0) {
      warnings.push(
        `${label} uses ${unknown.join(', ')}, which this editor does not know: whatever ` +
          'assets those components need are not in the build.',
      );
    }
  }

  const shippedScenes = planScenes(registries, plan, scenes);

  report(0.7, 'Compiling scripts');
  const scripts = await planScripts(registries, plan, projectPath);

  /*
   * One file, and the only one the player reads before it knows anything.
   *
   * The asset table, the materials and the prefabs used to be three files
   * beside this one — three more round trips before the first frame, for
   * documents that are small and always needed. See format 4.
   */
  const build = assembleManifest(registries, {
    title,
    // The project's as found, every id kept — the player reads those its
    // build registers — with the build's own loading scene, `null` when its
    // scene does not ship, and the persistent scenes it ships.
    settings: withSetting(withSetting(project.settings, scenesLoading, loadingScene), scenesPersistent, persistent),
    scenes: shippedScenes,
    assets: assets.shipped,
    // Only what a shipped scene links to. An unused material or prefab asset is
    // no more part of the build than an unused texture is.
    materials: pick(materials, referenced),
    physicsMaterials: pick(physicsMaterials, referenced),
    prefabs: shippedPrefabs,
    scripts: scripts.file,
  });
  plan.addBytes(BUILD_LAYOUT.manifest, jsonOf(build, 2), { kind: 'manifest' });

  /*
   * GitHub Pages runs Jekyll, which leaves out every path starting with `_` —
   * the player's own folder did, and the page 404'd on itself unless the
   * author knew to add `.nojekyll`. The project's folders are the author's to
   * name, so this is said rather than refused.
   */
  const hidden = plan
    .files()
    .map((file) => file.path)
    .filter((path) => path.split('/').some((segment) => segment.startsWith('_')));
  if (hidden.length > 0) {
    const more = hidden.length > 3 ? `, and ${hidden.length - 3} more` : '';
    warnings.push(
      'GitHub Pages does not publish a path starting with "_" unless the folder holds a ' +
        `.nojekyll file: ${hidden.slice(0, 3).join(', ')}${more}.`,
    );
  }

  return {
    sceneCount: scenes.length,
    assetCount: assets.shipped.length,
    scriptCount: scripts.count,
    warnings,
  };
}

function union(lists: readonly (readonly AssetId[])[]): Set<AssetId> {
  const all = new Set<AssetId>();
  for (const list of lists) for (const id of list) all.add(id);
  return all;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * The entries of `source` named in `ids`: a library is read by id, and an id the
 * library does not hold is not one of them.
 */
function pick<T>(source: ReadonlyMap<AssetId, T>, ids: readonly AssetId[]): Map<AssetId, T> {
  const picked = new Map<AssetId, T>();
  for (const id of ids) {
    const held = source.get(id);
    if (held !== undefined) picked.set(id, held);
  }
  return picked;
}
