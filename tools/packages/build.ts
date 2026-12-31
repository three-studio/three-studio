import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { withExtensions } from './declarations.ts';
import { packagesInOrder } from './manifests.ts';

/*
 * `npm run build:packages`: every package as npm ships it, each into its own
 * `dist/`, with one build for them all. What a package is made of is what its
 * `exports` say, so a new one is built with no line of its own here.
 *
 * Two passes, because the repository's TypeScript is the native compiler: it
 * emits declarations and has no JavaScript API, so the tools that bundle both
 * are out. `tsc` writes the declarations, esbuild the JavaScript. Bundling is
 * no optimisation: the sources import each other with no extension, which no
 * consumer's Node could follow.
 */

const repo = fileURLToPath(new URL('../..', import.meta.url));

/** Runs a tool the repository installs, in a folder of its own. */
function runTool(script: string, args: readonly string[], folder: string): void {
  execFileSync(process.execPath, [join(repo, 'node_modules', script), ...args], { cwd: join(repo, folder), stdio: 'inherit' });
}

for (const manifest of packagesInOrder(repo)) {
  const { folder, name, exports } = manifest;
  const path = (...below: readonly string[]): string => join(repo, folder, ...below);
  const started = performance.now();

  // What a source deleted since then left would ship.
  rmSync(path('dist'), { recursive: true, force: true });
  // As it ships, whoever runs this: under `check:packages`, Vitest's
  // `NODE_ENV=test` reached Vite, and left a player that is not the one a game
  // gets in the `dist/` of each package that holds it.
  if (manifest.build !== undefined) execSync('npm run build', { cwd: path(), stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });

  // `./dist/core/index.js` is the bundle of `src/core/index.ts`.
  const entries = [...exports.values()].flatMap(({ file }) => {
    const entry = /^\.\/dist\/(.+)\.js$/.exec(file)?.[1];
    return entry === undefined ? [] : [path('src', `${entry}.ts`)];
  });
  if (entries.length > 0) {
    runTool('typescript/bin/tsc', ['-p', 'tsconfig.build.json'], folder);
    for (const file of readdirSync(path('dist'), { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.d.ts')) continue;
      const declaration = path('dist', file);
      const beside = (specifier: string): boolean => existsSync(join(dirname(declaration), `${specifier}.d.ts`));
      writeFileSync(declaration, withExtensions(readFileSync(declaration, 'utf8'), beside));
    }

    await build({
      entryPoints: entries,
      outdir: path('dist'),
      outbase: path('src'),
      bundle: true,
      // What loads at its first use stays a file of its own: in one file per
      // entry, an `import()` runs with everything else, as the page starts.
      splitting: true,
      chunkNames: 'chunks/[name]-[hash]',
      format: 'esm',
      platform: 'neutral',
      target: 'es2023',
      packages: 'external',
      // Vite alone defines it. Anywhere else, reading `DEV` of nothing throws.
      define: { 'import.meta.env.DEV': 'false' },
      // The root's config maps the packages onto their sources, and esbuild
      // would take it for want of another: it would inline them all.
      tsconfig: path('tsconfig.build.json'),
      logLevel: 'warning',
    });
  }

  if (exports.get('./styles.css')?.file === './dist/styles.css') {
    // From the editor's sources: Tailwind reads the classes of the folder it runs in.
    runTool('@tailwindcss/cli/dist/index.mjs', ['-i', join(repo, 'tools/packages/window.css'), '-o', path('dist/styles.css'), '--minify'], `${folder}/src`);
  }
  if (name === '@three-studio/runtime') {
    // The faults of three it was written against, for whoever installs it.
    cpSync(join(repo, 'patches'), path('dist/patches'), { recursive: true });
  }
  console.log(`${name}: built in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
