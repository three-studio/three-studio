import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { ASSETS_DIR, CACHE_DIR, SCRIPT_API_VERSION, activateCore } from '@three-studio/core';
import { Behaviour, activateRuntime, createRuntimeRegistries, scriptTypings } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { writeScriptTsconfig, writeScriptTypings } from '../../../packages/project/src/scripts/config';
import { buildScripts } from '../../../packages/project/test/scripts';
import { loadedInPage } from '../../../packages/runtime/test/scriptPage';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * What the editor writes into someone's working directory, and what a compiled
 * script bundle expects to find running: no file of a project, and each crosses
 * a version boundary.
 */

describe('the config and the typings of the scripts', () => {
  it('writes its own config under .studio and a project file that extends it', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    await writeScriptTsconfig(project);

    const studio = JSON.parse(await readFile(join(project, CACHE_DIR, 'tsconfig.json'), 'utf8'));
    // One level down, so the patterns have to climb back out.
    expect(studio.include.length).toBeGreaterThan(0);
    for (const pattern of studio.include) expect(pattern).toMatch(/^\.\.\//);

    const projectConfig = JSON.parse(await readFile(join(project, 'tsconfig.json'), 'utf8'));
    expect(projectConfig.extends).toBe('./.studio/tsconfig.json');
  });

  it('never overwrites a tsconfig the author has edited', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    await mkdir(join(project, CACHE_DIR), { recursive: true });
    const mine = JSON.stringify(
      { extends: './.studio/tsconfig.json', compilerOptions: { strict: false } },
      null,
      2,
    );
    await writeFile(join(project, 'tsconfig.json'), mine, 'utf8');

    // Opening a project writes the config again, which is where this used to
    // take the customisation with it.
    await writeScriptTsconfig(project);
    await writeScriptTsconfig(project);

    expect(await readFile(join(project, 'tsconfig.json'), 'utf8')).toBe(mine);
  });

  it('writes its own again when it differs, and leaves it when it does not: every build asks', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    const studio = join(project, CACHE_DIR, 'tsconfig.json');
    await writeScriptTsconfig(project);
    const written = await readFile(studio, 'utf8');

    await utimes(studio, 1, 1);
    await writeScriptTsconfig(project);
    expect((await stat(studio)).mtimeMs).toBe(1000);

    await writeFile(studio, '{ "compilerOptions": { "target": "ES5" } }', 'utf8');
    await writeScriptTsconfig(project);
    expect(await readFile(studio, 'utf8')).toBe(written);
  });

  it('bakes the API version into the shim so a stale bundle says so', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-shim-'));
    await mkdir(join(project, ASSETS_DIR, 'scripts'), { recursive: true });
    await writeFile(
      join(project, ASSETS_DIR, 'scripts', 'Door.ts'),
      `import { Behaviour } from '@three-studio/runtime';\nexport default class Door extends Behaviour {}\n`,
      'utf8',
    );
    const { code, errors } = await buildScripts(registries, project);
    expect(errors).toEqual([]);
    // On a page of the version before. The shim is compiled into the bundle at
    // build time; its check is what turns "a method vanished" into a sentence
    // instead of a TypeError deep in someone's behaviour — a project's scripts
    // compiled against version 4 met a page of version 5 this way.
    const api = { version: SCRIPT_API_VERSION - 1, Behaviour, bundle: undefined };
    Reflect.set(globalThis, '__STUDIO_SCRIPT_API__', api);
    try {
      runInThisContext(code);
      await expect(api.bundle).rejects.toThrow(
        `These scripts were compiled against version ${SCRIPT_API_VERSION} of the studio API, but version ${SCRIPT_API_VERSION - 1} is running. Rebuild the project's scripts.`,
      );
    } finally {
      Reflect.deleteProperty(globalThis, '__STUDIO_SCRIPT_API__');
    }

    // And on this one's.
    expect([...(await loadedInPage(code)).classes.values()].map((type) => type.name)).toEqual(['Door']);
  });

  it('writes the typings it is handed whole, beside the config', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-typings-'));
    const runtime = createRuntimeRegistries();
    activateCore(runtime);
    activateRuntime(runtime);

    await writeScriptTypings(project, scriptTypings(runtime));

    const typings = await readFile(join(project, CACHE_DIR, 'studio-runtime.d.ts'), 'utf8');
    expect(typings).toBe(scriptTypings(runtime));
    expect(typings).toContain("declare module '@three-studio/runtime'");
  });
});
