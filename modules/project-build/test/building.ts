import { cp, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BUILD_LAYOUT, CACHE_DIR, assertDefined, decodeBuildManifest, decodeJson, unwrap, type AssetKind } from '@three-studio/core';
import type { BackendRegistries, Project } from '@three-studio/project';
import * as projectBuildBackend from '@three-studio/project-build/backend';
import { buildProfiles } from '@three-studio/project-build/core';
import { commandLine, contentsOf, write } from '../../../test/samples/commandLine';
import { wholeProject } from '../../../test/samples/wholeProject';
import { buildProfileOf, exportBuild } from '../src/backend/buildGame';
import { builtInRegistries } from './registries';

/*
 * A game built for a test, by the command line or from an open project, with a
 * player small enough to read: what the tests here build with, and those of the
 * modules whose assets a build carries.
 */

const PLAYER = `<!doctype html>
<html>
  <head>
    <title>Player</title>
    <script type="module" src="./player/main.js"></script>
  </head>
  <body></body>
</html>
`;

/**
 * What the player says of its modules: `sparks` comes with the samples' beacons
 * and relays, its file in a folder of the player's as any chunk is, and `trails`
 * with nothing there is.
 */
const MODULES = [
  { id: 'sparks', needs: [], files: ['player/sparks.js'], later: [], types: ['sample.beacon', 'sample.relay'], kinds: [], members: [] },
  { id: 'trails', needs: [], files: ['player/trails.js'], later: [], types: ['trail'], kinds: [], members: [] },
];

/** Puts that player in a folder, and answers it: a place a build looks for one. */
async function playerIn(root: string): Promise<string> {
  await write(join(root, 'player', 'index.html'), PLAYER);
  await write(join(root, 'player', 'modules.json'), JSON.stringify(MODULES));
  for (const { id } of MODULES) await write(join(root, 'player', 'player', `${id}.js`), `// ${id}`);
  await write(join(root, 'player', 'player', 'main.js'), '// the player');
  return root;
}

/** The command line with what builds a game in it, over the registries a test brings or the kernel's and the build's. */
export async function buildingCommandLine(registries: BackendRegistries = builtInRegistries()) {
  const cli = await commandLine(registries, async (root) => projectBuildBackend.gameBuilder({ registries, playerRoots: [await playerIn(root)] }));
  const { project, root, run } = cli;
  return {
    ...cli,
    /** Builds a profile of a project held open, as an editor does: from its session, and not from the files alone. */
    async buildOpen(session: Project = project, profileId: string | null = null): Promise<void> {
      const profile = await buildProfileOf(registries, session, profileId);
      await exportBuild({ registries, playerRoots: [root] }, session, profile, cli.out, () => undefined);
    },
    /**
     * The build it makes of what git keeps of the project, in another place, as
     * a CI does: where it is, and the copies made on the way.
     */
    async buildCheckout(...options: string[]) {
      const checkout = join(root, 'runner', 'work');
      await cp(project.path, checkout, { recursive: true, filter: (path) => basename(path) !== CACHE_DIR });
      const built = join(root, 'runner', 'out');
      const { status, said } = await run('build', checkout, '--out', built, ...options);
      if (status !== 0) throw new Error(`the checkout did not build: ${said.join('\n')}`);
      return { built, copies: Object.keys(await contentsOf(join(checkout, CACHE_DIR, 'imported'))) };
    },
  };
}

/** That whole project, with two profiles that ship its second scene: one what its scenes reach, `all` every asset. */
export async function wholeBuildingProject() {
  const cli = await buildingCommandLine();
  await wholeProject(cli);
  const { project, scenes } = await cli.project.load(null);
  const yard = assertDefined(scenes.find(({ name }) => name === 'Yard'), 'the second scene').id;
  const web = { ...assertDefined(buildProfiles.default[0], 'the default profile'), scenes: [project.startScene, yard] };
  await cli.project.setSettings({ [buildProfiles.id]: [web, { ...web, id: 'all', name: 'Everything', includeAllAssets: true }] });
  return cli;
}

/**
 * The report of a build of an open project that ships every asset, into this
 * folder of `root`; its page, the manifest it wrote, and the one file of a kind
 * in it.
 */
export async function builtFrom({ project, root }: { readonly project: Project; readonly root: string }, registries: BackendRegistries, folder = 'out') {
  const out = join(root, folder);
  const everything = { ...(await buildProfileOf(registries, project, null)), includeAllAssets: true };
  const report = await exportBuild({ registries, playerRoots: [await playerIn(root)] }, project, everything, out, () => undefined);
  const json = await readFile(join(out, BUILD_LAYOUT.manifest), 'utf8');
  const build = unwrap(decodeBuildManifest(unwrap(decodeJson(json), 'build.json')), 'build.json');
  const bundleOf = async (kind: AssetKind) => {
    const path = assertDefined(build.bundles[kind], `the one file of ${kind} in the build`);
    return { path, text: await readFile(join(out, BUILD_LAYOUT.game, path), 'utf8') };
  };
  return { ...report, out, page: await readFile(join(out, BUILD_LAYOUT.page), 'utf8'), build, bundleOf };
}

/** What a build ships, by path, less the hash in each file's name. */
export async function shippedIn(built: string): Promise<string[]> {
  return Object.keys(await contentsOf(built)).map((path) => path.replace(/\.[0-9a-f]{8}(?=[./])/, '')).sort();
}
