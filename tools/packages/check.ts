import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { installOutside, run } from './outside.ts';

/*
 * The packages as whoever installs them gets them: packed, installed in a
 * folder outside the repository, then compiled and run there.
 *
 * In the repository an alias answers `@three-studio/*` with a source, one
 * `node_modules` lends each package what another one asked for, and Vite fills
 * in what only Vite knows. All of it hides a package that works nowhere else:
 * types that read as `any`, a page that throws as it loads, a need nobody
 * declared. Nothing here can borrow any of that.
 */

const repo = fileURLToPath(new URL('../..', import.meta.url));

describe.concurrent('the packages, installed outside the repository', () => {
  /** The project outside: installed, with nothing compiled yet. */
  let outside = '';
  /** Where what it makes goes. */
  let work = '';

  const bin = (name: string, ...args: string[]): Promise<string> => run(join(outside, 'node_modules/.bin', name), args, outside);

  beforeAll(async () => {
    const folder = await mkdtemp(join(tmpdir(), 'outside-'));
    outside = join(folder, 'app');
    work = join(folder, 'work');
    await run('node', ['tools/packages/build.ts'], repo);
    await installOutside(outside);
    // Its own options and none of ours: strict, Node's resolution.
    await bin('tsc', '--init');
    // As the runtime's README has it done: the patch it ships is the one of the three it asks for.
    await run('node', [join(repo, 'node_modules/patch-package/index.js'), '--error-on-fail', '--patch-dir', 'node_modules/@three-studio/runtime/dist/patches'], outside);
  });

  it.each([
    ['page', 'a bundler', ['--module', 'esnext', '--moduleResolution', 'bundler']],
    ['page', 'Node', []],
    ['node', 'a bundler', ['--module', 'esnext', '--moduleResolution', 'bundler']],
    ['node', 'Node', []],
  ])('compile, their declarations too: tsconfig.%s.json, as %s finds them', async (program, _who, resolution) => {
    const compiled = bin('tsc', '--project', `tsconfig.${program}.json`, '--pretty', 'false', ...resolution);
    const said = await compiled.catch((cause: unknown) => {
      // It leaves so with a fault, which may be someone else's; with none to show, it did not compile.
      if (!String(cause).includes('error TS')) throw cause;
      return String(cause);
    });
    // A fault in the declarations of someone else's library is theirs.
    const faults = said.split(/\n(?=\S)/).filter((fault) => /(^|: )error TS/.test(fault) && !/^node_modules\/(?!@three-studio\/)/.test(fault));
    expect(faults).toEqual([]);
  });

  it('build in Node what the command line builds, from a scene that holds every component type', async () => {
    await run('node', ['project.ts', work], outside);
    await bin('three-studio-cli', 'build', join(work, 'Outside'), '--out', join(work, 'again'));
    const [built, again] = await Promise.all(['built', 'again'].map((folder) => readFile(join(work, folder, 'files.json'), 'utf8')));
    expect(again).toBe(built);
  });
});
