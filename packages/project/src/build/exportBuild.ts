import { readFile, readdir } from 'node:fs/promises';
import {
  BUILD_LAYOUT,
  collectSceneAssets,
  eachComponent,
  findScene,
  unknownComponentTypes,
  basePathProblem,
  buildActiveProfile,
  buildProfiles,
  decodeScene,
  documentsOf,
  encodeLibraries,
  formatDiagnostics,
  jsonOf,
  normalizeBasePath,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  unwrap,
  withSetting,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type AssetManifest,
  type BuildProfile,
  type Libraries,
  type SceneDoc,
  type SceneEntry,
  type SceneId,
  type SettingsValues,
} from '@three-studio/core';
import type { ExportProgress, ExportResult } from '@three-studio/host-api';
import type { ProjectHost } from '../host';
import { resolveInside } from '../paths';
import { ProjectError, projectSettings, readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { AssetError } from '../assets/assetFiles';
import { readLibraries } from '../assets/assetLibraries';
import type { ProjectRegistries } from '../kinds/kindBackend';
import { findPlayer } from '../game/prebuilt';
import { sizeOf } from './buildFiles';
import { BuildPlan } from './buildPlan';
import { assembleManifest } from '../game/manifest';
import { BUILD_ROOTS, claimOutputFolder } from './outputFolder';
import { shippingOf } from '../game/shipping';
import { planAssets } from './steps/assets';
import { planBundles } from './steps/bundles';
import { planPlayer, type Player } from './steps/player';
import { PLAYER_MODULES, modulesUsed, readPlayerModules } from './playerModules';
import { planScenes } from './steps/scenes';
import { writeBuild } from './writeBuild';

/*
 * `ExportProgress` and `ExportResult` come from core rather than being declared
 * again here. What a build of the scripts answers was once declared twice, and
 * the two drifted the moment one side gained a field.
 */

/**
 * The profile of an id, or the active one for `null`.
 *
 * Refused with those the project has: an id is the author's own text, and the
 * list is what tells a mistyped one from a profile deleted in another window,
 * which an active profile can go on naming.
 */
export function buildProfileOf(settings: SettingsValues, id: string | null): BuildProfile {
  const profiles = settings.get(buildProfiles);
  const wanted = id ?? settings.get(buildActiveProfile);
  const profile = profiles.find((candidate) => candidate.id === wanted);
  if (profile === undefined) {
    const known = profiles.map((each) => `${each.id} ("${each.name}")`).join(', ');
    throw new ProjectError(`No build profile "${wanted}". This project has ${known}.`);
  }
  return profile;
}

/** What an export takes of the open project beside its folder. */
export interface ExportSource {
  /** The folders this project's exports are writing into: one that is there is refused. */
  readonly exporting: Set<string>;
  /** The project's assets as its files stand now, each with its copy; asked once everything that needs none has been refused. */
  readonly assets: () => Promise<AssetManifest>;
}

/**
 * Writes a self-contained web build from a build profile.
 *
 * The player itself is prebuilt (`apps/player`), so exporting copies it
 * and adds what the profile asks for: the scenes, the assets and the documents
 * they reference, and the compiled scripts. No bundler runs here — an export
 * should not depend on a toolchain being installed next to the app.
 *
 * **Planned, then written.** Every file is decided, read and hashed first, and
 * nothing in the output folder changes until all of it has worked: a script
 * that does not compile, a scene that cannot be read or a name a build cannot
 * hold is found while the folder still holds the previous build, whole.
 */
export async function exportBuild(
  { registries, playerRoots }: Pick<ProjectHost, 'registries' | 'playerRoots'>,
  projectPath: string,
  profile: BuildProfile,
  outputDir: string,
  held: ExportSource,
  onProgress: (progress: ExportProgress) => void,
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

  const folder = await findPlayer(playerRoots);
  // The player's own names have to be the layout's, or the export would ship
  // what it does not own — a player built before format 7 still has `_studio/`.
  const playerNames: readonly string[] = [BUILD_LAYOUT.page, BUILD_LAYOUT.icon, BUILD_LAYOUT.player, PLAYER_MODULES];
  const unknown = (await readdir(folder)).filter(
    (name) => !name.startsWith('.') && !playerNames.includes(name),
  );
  if (unknown.length > 0) {
    throw new AssetError(
      `The web player holds ${unknown.join(', ')}, which a build has no place for. ` +
        'Rebuild it: `npm run build:web`.',
    );
  }
  const player = { folder, modules: await readPlayerModules(folder) };
  const roots = BUILD_ROOTS;

  // Before anything is read or written, and after the two refusals above that
  // need no folder at all: a folder the export must not touch is the author's
  // to fix, and finding out once the copy has started is too late.
  const release = await claimOutputFolder(outputDir, projectPath, roots, held.exporting);
  try {
    const plan = new BuildPlan(new Set(roots));
    const planned = await planExport(registries, plan, projectPath, held.assets, profile, player, base, report);

    report(0.8, 'Writing the build');
    await writeBuild(plan, outputDir, roots, (fraction) =>
      report(0.8 + 0.2 * fraction, 'Writing the build'),
    );

    report(1, 'Done');
    return {
      profile: { id: profile.id, name: profile.name },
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
  registries: ProjectRegistries,
  plan: BuildPlan,
  projectPath: string,
  assetsNow: ExportSource['assets'],
  profile: BuildProfile,
  player: Player,
  base: string,
  report: (fraction: number, step: string) => void,
): Promise<Omit<ExportResult, 'profile' | 'outputDir' | 'size'>> {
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
  const manifest = await assetsNow();
  const libraries = await readLibraries(registries, projectPath, manifest.assets);
  const byId = new Map(manifest.assets.map((asset) => [asset.id, asset]));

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
      : union(scenes.map(({ scene }) => collectSceneAssets(registries, scene, libraries, knownAssets)))),
  ].sort();

  // Each the one way its kind ships: a file here, a document in the manifest, or
  // its kind's bundle, which holds every asset of the kind once one is named.
  const files: AssetEntry[] = [];
  const kinds = new Set<AssetKind>();
  for (const id of referenced) {
    const entry = byId.get(id);
    if (!entry) {
      warnings.push(`Asset ${id} is referenced by a scene but is not in the project.`);
      continue;
    }
    kinds.add(entry.kind);
    const shipping = shippingOf(registries, entry);
    if (shipping === 'file') files.push(entry);
    // A document that was refused, or gone before it was read, ships nowhere: a
    // prefab's instances are empty and a material's links play their own values,
    // as in the editor, which names the file too.
    const library = libraries.get(entry.kind);
    if (shipping === 'document' && library?.documents.has(id) !== true) {
      const label = registries.assetKinds.get(entry.kind)?.label ?? entry.kind;
      const faults = library?.refused.get(id)?.diagnostics ?? [];
      const said = `${label} ${entry.path} could not be read and is not in this build`;
      warnings.push(formatDiagnostics(faults.length > 0 ? `${said}:` : `${said}.`, faults));
    }
  }
  const assets = await planAssets(registries, plan, projectPath, files, (done, total) =>
    report(0.25 + 0.4 * (done / Math.max(total, 1)), 'Reading assets'),
  );
  warnings.push(...assets.warnings);

  // Only what a shipped scene links to. An unused material or prefab asset is
  // no more part of the build than an unused texture is.
  const shippedLibraries: Libraries = new Map(
    [...libraries].map(([kind, { format, documents }]) => [kind, { format, documents: pick(documents, referenced) }]),
  );

  // A plugin's component, or a newer editor's: kept as found, and opaque. What
  // it needs cannot ship, and a scene that works in the editor holding the
  // plugin should not fail in silence everywhere else.
  for (const [label, host] of [
    ...scenes.map(({ entry, scene }) => [`Scene "${entry.name}"`, scene] as const),
    ...[...documentsOf(shippedLibraries, prefabKind)].map(([id, prefab]) => [`Prefab ${id}`, prefab] as const),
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

  report(0.7, 'Compiling');
  // Not a kind nothing here names an asset of: a game that runs no script is
  // not refused for one that does not compile, nor made to carry them.
  const bundles = await planBundles(registries, plan, projectPath, manifest.assets.filter(({ kind }) => kinds.has(kind)));
  warnings.push(...bundles.warnings);

  report(0.75, 'Reading the player');
  // Of every document that ships: a prefab only a script places, among them.
  const types = new Set<string>();
  for (const { scene } of scenes) for (const [, { type }] of eachComponent(scene)) types.add(type);
  for (const { format, documents } of shippedLibraries.values()) {
    for (const document of documents.values()) for (const { type } of format.components?.(document) ?? []) types.add(type);
  }
  const modules = modulesUsed(player.modules, { types, kinds, texts: bundles.texts });
  // The profile's title, or the project's name when it has none: a tab saying
  // nothing is worse than one saying what the folder is called.
  const title = profile.title.trim() || project.name;
  // The scenes a game starts on: its entry, and the persistent ones beside it.
  const first = shippedScenes.filter(({ id }, index) => index === 0 || persistent.includes(id)).map(({ path }) => path);
  await planPlayer(plan, player, modules, {
    title,
    base,
    awaited: [BUILD_LAYOUT.manifest, ...[...first, ...bundles.paths.values()].map((path) => `${BUILD_LAYOUT.game}/${path}`)],
  });

  /*
   * One file, and the only one the player reads before it knows anything.
   *
   * The asset table, the materials and the prefabs used to be three files
   * beside this one — three more round trips before the first frame, for
   * documents that are small and always needed. See format 4.
   */
  const build = assembleManifest({
    title,
    modules: modules.map(({ id }) => id),
    // The project's as found, every id kept — the player reads those its
    // build registers — with the build's own loading scene, `null` when its
    // scene does not ship, and the persistent scenes it ships.
    settings: withSetting(withSetting(project.settings, scenesLoading, loadingScene), scenesPersistent, persistent),
    scenes: shippedScenes,
    assets: assets.shipped,
    libraries: encodeLibraries(registries, shippedLibraries),
    bundles: bundles.paths,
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
    // Every asset that ships, whichever way it does.
    assetCount:
      assets.shipped.length +
      [...shippedLibraries.values()].reduce((count, { documents }) => count + documents.size, 0) +
      bundles.assetCount,
    modules,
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
