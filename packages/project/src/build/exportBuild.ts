import { readdir } from 'node:fs/promises';
import {
  BUILD_LAYOUT,
  assertDefined,
  basePathProblem,
  buildActiveProfile,
  buildProfiles,
  findScene,
  jsonOf,
  normalizeBasePath,
  type AssetManifest,
  type BuildProfile,
  type ProjectFile,
  type SceneEntry,
  type SettingsValues,
} from '@three-studio/core';
import type { ExportProgress, ExportResult } from '@three-studio/host-api';
import { gameFromFiles, type GameChoice, type SavedGame } from '../game/fromFiles';
import { PLAYER_MODULES } from '../game/playerModule';
import { findPlayer } from '../game/prebuilt';
import type { ProjectHost } from '../host';
import { readProject } from '../projectFile';
import { discoverScenes } from '../sceneScan';
import { sizeOf } from './buildFiles';
import { BuildPlan } from './buildPlan';
import { BUILD_ROOTS, claimOutputFolder } from './outputFolder';
import { modulesUsed, readPlayerModules } from './playerModules';
import { planAssets } from './steps/assets';
import { planBundles } from './steps/bundles';
import { planPlayer, type Player } from './steps/player';
import { planScenes } from './steps/scenes';
import { writeBuild } from './writeBuild';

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
    throw new Error(`No build profile "${wanted}". This project has ${known}.`);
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
      throw new Error(`No exporter for target "${String(unreachable)}".`);
    }
  }

  // Before anything is written: a base that cannot be expressed is a typo in
  // the profile, and finding out after the assets have been copied costs the
  // author a whole export to learn one line.
  const problem = basePathProblem(profile.basePath);
  if (problem) throw new Error(problem);
  const base = normalizeBasePath(profile.basePath);

  const folder = await findPlayer(playerRoots);
  // The player's own names have to be the layout's, or the export would ship
  // what it does not own — a player built before format 7 still has `_studio/`.
  const playerNames: readonly string[] = [BUILD_LAYOUT.page, BUILD_LAYOUT.icon, BUILD_LAYOUT.player, PLAYER_MODULES];
  const unknown = (await readdir(folder)).filter(
    (name) => !name.startsWith('.') && !playerNames.includes(name),
  );
  if (unknown.length > 0) {
    throw new Error(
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
    report(0.05, 'Reading the project');
    const project = await readProject(projectPath);
    const { scenes } = await discoverScenes(projectPath);
    const game = (choice: GameChoice) => gameFromFiles(registries, projectPath, async () => (await held.assets()).assets, choice);
    const planned = await planExport(plan, { project, scenes, game }, profile, player, base, report);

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

/** What an export reads of the open project. */
interface ExportedProject {
  /** Its file and its scenes, as `Project.load` answers them. */
  readonly project: ProjectFile;
  readonly scenes: readonly SceneEntry[];
  game(choice: GameChoice): Promise<SavedGame>;
}

/** Everything the export decides, read and hashed, with nothing written. */
async function planExport(
  plan: BuildPlan,
  { project, scenes: known, game: gameOf }: ExportedProject,
  profile: BuildProfile,
  player: Player,
  base: string,
  report: (fraction: number, step: string) => void,
): Promise<Pick<ExportResult, 'sceneCount' | 'assetCount' | 'modules' | 'warnings'>> {
  const warnings: string[] = [];
  // An empty list means the start scene, so a project that never opened the
  // build settings still exports something sensible. Ids, as everything that
  // refers to a scene is.
  const wanted = profile.scenes.length > 0 ? profile.scenes : [project.startScene];
  const scenes = wanted.filter((id) => {
    const there = findScene(known, id) !== undefined;
    // A warning, not a refusal. A profile is written once and the scenes it
    // names live in the Finder, where one can be deleted or moved out months
    // later; refusing the whole export for that means the author cannot ship
    // the eleven levels that are still there. Loud, and it does not stop the
    // build — the same trade an asset that is gone makes.
    if (!there) warnings.push(`This profile ships a scene the project no longer has (${id}).`);
    return there;
  });
  if (scenes.length === 0) throw new Error('This profile ships no scene this project still has.');

  const game = await gameOf({ scenes, everyAsset: profile.includeAllAssets });
  warnings.push(...game.warnings);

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

  const scenePaths = planScenes(plan, game.scenes);
  const bundlePaths = planBundles(plan, game.bundles);
  const assets = await planAssets(plan, game.assets, (done, total) =>
    report(0.25 + 0.5 * (done / Math.max(total, 1)), 'Reading assets'),
  );
  warnings.push(...assets.warnings);

  const modules = modulesUsed(player.modules, { ...game.uses, texts: game.bundles.map(({ text }) => text) });
  // The profile's title, or the project's name when it has none: a tab saying
  // nothing is worse than one saying what the folder is called.
  const title = profile.title.trim() || project.name;
  const first = game.scenes.filter(({ id }) => game.startsOn.has(id)).map(({ id }) => placed(scenePaths, id));
  await planPlayer(plan, player, modules, {
    title,
    base,
    awaited: [BUILD_LAYOUT.manifest, ...[...first, ...bundlePaths.values()].map((path) => `${BUILD_LAYOUT.game}/${path}`)],
  });

  /*
   * One file, and the only one the player reads before it knows anything.
   *
   * The asset table, the materials and the prefabs used to be three files
   * beside this one — three more round trips before the first frame, for
   * documents that are small and always needed. See format 4.
   */
  const manifest = game.manifest({
    title,
    modules: modules.map(({ id }) => id),
    scene: ({ id }) => placed(scenePaths, id),
    asset: ({ entry }) => placed(assets.paths, entry.id),
    bundle: ({ kind }) => placed(bundlePaths, kind),
  });
  plan.addBytes(BUILD_LAYOUT.manifest, jsonOf(manifest, 2), { kind: 'manifest' });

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

  return { sceneCount: game.scenes.length, assetCount: game.assetCount, modules, warnings };
}

/** Where a part of the game was planned: every one was, before anything asks. */
function placed<K extends string>(paths: ReadonlyMap<K, string>, part: K): string {
  return assertDefined(paths.get(part), `the place of ${part} in the build`);
}
