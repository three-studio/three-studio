import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '../../packages/core/src/conform.ts';
import { examplesIn } from './examples.ts';
import { packagesInOrder } from './manifests.ts';

const repo = fileURLToPath(new URL('../..', import.meta.url));

/** What a project needs that no package of ours can ask of it: a compiler, a bundler, the types of what has none, and the editor's font. */
const ITS_OWN: readonly string[] = ['typescript', 'vite', '@types/node', '@types/react', '@types/react-dom', '@types/three', '@fontsource-variable/inter'];

/** The layers whose parts a root activates. */
const LAYERS: readonly string[] = ['core', 'runtime', 'editor', 'backend'];

/** Runs a program to its end, and answers what it printed; throws with it when it left with anything but 0. */
export function run(program: string, args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { cwd, maxBuffer: 1 << 26 }, (failure, stdout, stderr) => {
      if (failure === null) resolve(stdout);
      else reject(new Error(`${[program, ...args].join(' ')}\n${stdout}${stderr}`));
    });
  });
}

/**
 * Makes `folder`, outside the repository, a project that took every package
 * from npm: each one packed as it stands and installed from its tarball, what
 * they leave the app to bring beside them, and the roots of `outside/`.
 *
 * Our scope's registry is a closed port: a package left out of the list, or
 * named by another at a version that is not this one, is an error there and
 * never npm's copy of it.
 */
export async function installOutside(folder: string): Promise<void> {
  const packages = packagesInOrder(repo);
  const ours = new Set(packages.map(({ name }) => name));

  await cp(join(repo, 'tools/packages/outside'), folder, { recursive: true });
  await mkdir(join(folder, 'packed'));
  // Built already: each one's `prepack` would build them all again.
  await run('npm', ['pack', '--ignore-scripts', '--pack-destination', join(folder, 'packed'), ...packages.map((it) => `./${it.folder}`)], repo);

  // A list of the modules' parts for each layer, in the order every root of
  // the repository activates them: the roots go through it and name none.
  await mkdir(join(folder, 'modules'));
  for (const layer of LAYERS) {
    const parts = packages.filter((it) => it.folder.startsWith('modules/') && it.exports.has(`./${layer}`));
    const lines = [
      ...parts.map(({ name }, index) => `import * as part${index} from '${name}/${layer}';`),
      // `as const`: a list of them all alike would be of what they share, and lose what one gives beside its `activate`.
      `export const parts = [${parts.map((_part, index) => `part${index}`).join(', ')}] as const;`,
    ];
    await writeFile(join(folder, 'modules', `${layer}.ts`), `${lines.join('\n')}\n`);
  }

  // What each README shows, compiled as whoever copied it would: what opens a
  // project runs in Node, with its types, and the rest in a page, without.
  for (const it of packages) {
    for (const [name, code] of examplesIn(await readFile(join(repo, it.folder, 'README.md'), 'utf8'))) {
      const shown = join(folder, code.includes("'@three-studio/project'") ? 'readme-node' : 'readme', basename(it.folder));
      await mkdir(shown, { recursive: true });
      await writeFile(join(shown, name), code);
    }
  }
  // The pages drawn are theirs, beside registries that hold every module.
  for (const file of ['index.html', 'main.ts']) await cp(join(folder, 'readme/runtime', file), join(folder, 'game', file));
  await cp(join(folder, 'readme/editor/main.tsx'), join(folder, 'window/main.tsx'));

  const brought = packages.flatMap(({ needs }) => [...needs].flatMap(([name, { kind }]) => (kind === 'dependency' || ours.has(name) ? [] : [name])));
  const dependencies: Record<string, string> = {};
  for (const { name, version } of packages) dependencies[name] = `file:packed/${name.slice(1).replace('/', '-')}-${version}.tgz`;
  for (const name of new Set([...brought, ...ITS_OWN])) dependencies[name] = await versionHere(name);
  await writeFile(join(folder, 'package.json'), JSON.stringify({ name: 'outside', private: true, type: 'module', dependencies }, null, 2));
  await writeFile(join(folder, '.npmrc'), '@three-studio:registry=http://127.0.0.1:9/\nfetch-retries=0\n');
  await run('npm', ['install', '--prefer-offline', '--no-audit', '--no-fund'], folder);
}

/** The version of someone else's package that the repository runs. */
async function versionHere(name: string): Promise<string> {
  const manifest: unknown = JSON.parse(await readFile(join(repo, 'node_modules', name, 'package.json'), 'utf8'));
  if (!isRecord(manifest) || typeof manifest['version'] !== 'string') throw new Error(`${name} gives no version.`);
  return manifest['version'];
}
