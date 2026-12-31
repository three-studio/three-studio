import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import {
  CACHE_DIR,
  assertDefined,
  createEntity,
  decodeScene,
  insertEntity,
  serializeScene,
  unwrap,
  type AssetId,
  type ComponentDoc,
} from '@three-studio/core';
import { createProject, gameBuilder, type BackendRegistries } from '@three-studio/project';
import { run } from '../src/run';
import { builtInRegistries } from './registries';

/*
 * The command line as its root runs it, over a project of its own: a new one,
 * in a folder that also holds a player and room for a build. With the kernel's
 * registries unless a test brings its own, a module's in them.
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

export async function commandLine(registries: BackendRegistries = builtInRegistries()) {
  const root = await mkdtemp(join(tmpdir(), 'studio-cli-'));
  await write(join(root, 'player', 'index.html'), PLAYER);
  await write(join(root, 'player', 'modules.json'), JSON.stringify(MODULES));
  for (const { id } of MODULES) await write(join(root, 'player', 'player', `${id}.js`), `// ${id}`);
  await write(join(root, 'player', 'player', 'main.js'), '// the player');
  const playerRoots = [root];
  const project = await createProject({ registries, playerRoots, onAssetsChanged: () => undefined }, 'Races', root);

  async function runCommand(...args: string[]) {
    const printed: string[] = [];
    const said: string[] = [];
    const status = await run(args, {
      registries,
      playerRoots,
      builder: gameBuilder(registries.assetKinds),
      print: (text) => void printed.push(text),
      say: (text) => void said.push(text),
    });
    return { status, printed, said };
  }

  return {
    registries,
    playerRoots,
    project,
    /** A file of the project, by its path in it. */
    at: (path: string): string => join(project.path, ...path.split('/')),
    /** Where a build goes: a folder beside the project, not made yet. */
    out: join(root, 'out'),
    /** Runs one command, and answers its status with each text it printed and each it said. */
    run: runCommand,
    /**
     * The build it makes of what git keeps of the project, in another place, as
     * a CI does: where it is, and the copies made on the way.
     */
    async buildCheckout(...options: string[]) {
      const checkout = join(root, 'runner', 'work');
      await cp(project.path, checkout, { recursive: true, filter: (path) => basename(path) !== CACHE_DIR });
      const built = join(root, 'runner', 'out');
      const { status, said } = await runCommand('build', checkout, '--out', built, ...options);
      if (status !== 0) throw new Error(`the checkout did not build: ${said.join('\n')}`);
      return { built, copies: Object.keys(await contentsOf(join(checkout, CACHE_DIR, 'imported'))) };
    },
    /** Puts one more entity in the project's scene, holding these components. */
    async place(...components: ComponentDoc[]): Promise<void> {
      const { scenePath, sceneJson } = await project.load(null);
      const scene = unwrap(decodeScene(registries, sceneJson), scenePath);
      insertEntity(scene, createEntity('Placed', components));
      await project.saveScene(scenePath, serializeScene(registries, scene));
    },
    /** The id a file of the project got as an asset. */
    async idOf(path: string): Promise<AssetId> {
      const { manifest } = await project.listAssets();
      return assertDefined(manifest.assets.find((asset) => asset.path === path), path).id;
    },
  };
}

/** Writes a file, and the folders it is in. */
export async function write(file: string, contents: string | Buffer): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

/** Everything a folder holds, by path; nothing for one that is not there. */
export async function contentsOf(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(await Promise.all(files.map(async (file) => [relative(folder, file), await readFile(file, 'latin1')] as const)));
}

/** What a build ships, by path, less the hash in each file's name. */
export async function shippedIn(built: string): Promise<string[]> {
  return Object.keys(await contentsOf(built)).map((path) => path.replace(/\.[0-9a-f]{8}(?=[./])/, '')).sort();
}
