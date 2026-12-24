import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CACHE_DIR } from '@three-studio/core';
import { writeScriptTypings } from '../../../packages/project/src/scripts/scripts';

/*
 * The typings a project's scripts are written against, compiled with a probe
 * that holds them to the sources they describe.
 *
 * TypeScript 7 has no JS API (see `packages/core/package.json`), so the check
 * is the compiler itself, run over the probe. It costs about a quarter of a
 * second, and it is the difference between a script author reading an API and
 * reading a description of one.
 */

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** A path a TypeScript import can carry, on a machine whose separator is `\`. */
export const importable = (...parts: string[]): string =>
  JSON.stringify(join(repoRoot, ...parts).split(sep).join('/'));

/**
 * `import.meta.env` is Vite's, declared by `vite/client` in the repo's own
 * config. A probe reaches the runtime sources, one of which reads it, and it
 * resolves no types of its own — so the one it needs is stated here.
 */
const SHIMS = `interface ImportMeta { readonly env: Record<string, unknown> }\n`;

/**
 * What the compiler refuses of `probe` in a project whose scripts have these
 * typings, or an empty text. `sources` are the package names the probe's
 * sources import, beside core's, each with the folder it stands for.
 */
export async function refusedBy(typings: string, probe: string, sources: Readonly<Record<string, string>> = {}): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'studio-typings-'));
  await writeScriptTypings(project, typings);
  const paths = Object.entries({ '@three-studio/core': 'packages/core/src', ...sources }).flatMap(([name, folder]) => [
    [name, [join(repoRoot, folder, 'index.ts')]],
    [`${name}/*`, [join(repoRoot, folder, '*')]],
  ]);
  const tsconfig = {
    compilerOptions: {
      target: 'ES2023',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      // Nothing ambient beyond what is listed: a project of someone's own has no
      // `@types/node` either.
      types: [],
      paths: Object.fromEntries(paths),
    },
    include: ['probe.ts', 'shims.d.ts', `../${CACHE_DIR}/studio-runtime.d.ts`],
  };

  const folder = join(project, 'probe');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'probe.ts'), probe, 'utf8');
  await writeFile(join(folder, 'shims.d.ts'), SHIMS, 'utf8');
  await writeFile(join(folder, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2), 'utf8');

  // Through node rather than `.bin/tsc`, which is a shell script on one
  // platform and a `.cmd` on another.
  const compiler = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
  const compiled = await run(process.execPath, [compiler, '--noEmit', '-p', join(folder, 'tsconfig.json')]).catch(
    (cause: { stdout?: string; stderr?: string }) => cause,
  );
  // tsc reports type errors on stdout and exits non-zero; both are shown, so
  // a failure reads as the divergence it is rather than as an exit code.
  return `${compiled.stdout ?? ''}${compiled.stderr ?? ''}`;
}
