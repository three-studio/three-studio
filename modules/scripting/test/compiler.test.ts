import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Script } from 'node:vm';
import { describe, expect, it, onTestFinished } from 'vitest';
import { esbuildBinaryPath, packagedBinary } from '../src/backend/compiler';
import { writeScriptTsconfig } from '../src/backend/config';
import { backendRegistries } from './backendRegistries';
import { buildScripts } from './buildScripts';

const registries = backendRegistries();

/*
 * Play compiles what is on disk, whatever was edited since the last build. A
 * cache keyed on the script assets alone answered with the old bundle after an
 * edit to anything a script imports — a `.json` data asset, a helper outside
 * `assets/` — and since it lived in the main process, closing the window did not
 * clear it: only relaunching the app did.
 */

const scriptLogging = (imports: string, logged: string): string =>
  `import { Behaviour } from '@three-studio/runtime';\n${imports}\n` +
  `export default class Spin extends Behaviour { onStart(): void { this.log(${logged}); } }\n`;

async function projectWithScript(source: string): Promise<{ project: string; script: string }> {
  const project = await mkdtemp(join(tmpdir(), 'studio-script-build-'));
  await mkdir(join(project, 'assets/scripts'), { recursive: true });
  const script = join(project, 'assets/scripts/Spin.ts');
  await writeFile(script, source);
  return { project, script };
}

describe('a build after an edit made on disk', () => {
  it('compiles an edited script whose size changed', async () => {
    const { project, script } = await projectWithScript(scriptLogging('', "'VERSION_ONE'"));
    expect((await buildScripts(registries, project)).code).toContain('VERSION_ONE');

    await writeFile(script, scriptLogging('', "'VERSION_TWO_LONGER'"));
    expect((await buildScripts(registries, project)).code).toContain('VERSION_TWO_LONGER');
  });

  it('compiles an edited script whose size stayed the same', async () => {
    const { project, script } = await projectWithScript(scriptLogging('', "'VERSION_ONE'"));
    expect((await buildScripts(registries, project)).code).toContain('VERSION_ONE');

    await writeFile(script, scriptLogging('', "'VERSION_TWO'"));
    expect((await buildScripts(registries, project)).code).toContain('VERSION_TWO');
  });

  it('compiles an edited JSON data asset that the script imports', async () => {
    const { project } = await projectWithScript(
      scriptLogging("import tuning from '../data/tuning.json';", 'tuning.tag'),
    );
    await mkdir(join(project, 'assets/data'), { recursive: true });
    const data = join(project, 'assets/data/tuning.json');
    await writeFile(data, JSON.stringify({ tag: 'DATA_ONE' }));
    expect((await buildScripts(registries, project)).code).toContain('DATA_ONE');

    await writeFile(data, JSON.stringify({ tag: 'DATA_TWO' }));
    expect((await buildScripts(registries, project)).code).toContain('DATA_TWO');
  });

  it('compiles an edited helper outside assets/ that the script imports', async () => {
    const { project } = await projectWithScript(
      scriptLogging("import { tag } from '../../src/helper';", 'tag'),
    );
    await mkdir(join(project, 'src'), { recursive: true });
    const helper = join(project, 'src/helper.ts');
    await writeFile(helper, `export const tag = 'HELPER_ONE';\n`);
    expect((await buildScripts(registries, project)).code).toContain('HELPER_ONE');

    await writeFile(helper, `export const tag = 'HELPER_TWO';\n`);
    expect((await buildScripts(registries, project)).code).toContain('HELPER_TWO');
  });
});

/*
 * What a bundle hands the page is its classes, as data: the host decodes them
 * and gives them to the world that runs them. A bundle that registered its
 * classes itself filled a table of the page's, which every world then read.
 */
describe('what a bundle leaves', () => {
  it('leaves its classes as `scripts`, and holds nothing only a module may', async () => {
    const { project } = await projectWithScript(scriptLogging('', "'LEFT'"));
    const { code, errors } = await buildScripts(registries, project);

    expect(errors).toEqual([]);
    expect(code).toMatch(/^bundle\.scripts = \[/m);
    expect(code).not.toMatch(/^(import|export)\b/m);
  });

  it('is a script a page can load for a project without any', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-script-build-'));
    const { code, scriptCount } = await buildScripts(registries, project);

    expect(scriptCount).toBe(0);
    expect(() => new Script(code)).not.toThrow();
  });

  it('builds a helper with no default export beside the scripts without a warning', async () => {
    // Every .ts under assets/scripts is in the entry, helpers included; reading
    // a helper's missing default made esbuild warn at every build, and the
    // editor printed each warning to its Console.
    const { project } = await projectWithScript(scriptLogging("import { clamp } from './lib/mathx';", 'clamp(2)'));
    await mkdir(join(project, 'assets/scripts/lib'), { recursive: true });
    await writeFile(join(project, 'assets/scripts/lib/mathx.ts'), 'export function clamp(value: number): number { return Math.min(value, 1); }\n');
    const { errors, warnings, scriptCount } = await buildScripts(registries, project);

    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(scriptCount).toBe(2);
  });

  it('checks for version 6 of the script API, the first whose collisions and queries give the entity', async () => {
    const { project } = await projectWithScript(scriptLogging('', "'VERSIONED'"));
    const { code } = await buildScripts(registries, project);

    expect(code).toContain('api.version !== 6');
  });
});

/*
 * A page loads the scripts as one classic script, which has neither of these.
 * Both are said as the author compiles, on the line that asks: found out in the
 * page, the first is an `undefined` and the second a bundle that does not run.
 */
describe('what only a module has', () => {
  it('reads `import.meta` as an empty object, and warns on its line', async () => {
    const { project } = await projectWithScript(scriptLogging('', 'import.meta.url'));
    const { errors, warnings } = await buildScripts(registries, project);

    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      'assets/scripts/Spin.ts:3:73 — import.meta is empty here: a game loads its scripts as one classic script, not as modules.',
    ]);
  });

  it('refuses an import from a web address on its line, and lets `import()` ask for one as the game runs', async () => {
    const { project, script } = await projectWithScript(
      scriptLogging("import confetti from 'https://esm.sh/canvas-confetti';", 'confetti'),
    );
    const refused = await buildScripts(registries, project);

    expect(refused.errors).toEqual([
      'assets/scripts/Spin.ts:2:21 — A script cannot be built from a web address: put the file in the project, or load it as the game runs, by await import(…).',
    ]);

    await writeFile(script, scriptLogging('', "import('https://esm.sh/canvas-confetti')"));
    const { code, errors } = await buildScripts(registries, project);
    expect(errors).toEqual([]);
    expect(code).toContain('import("https://esm.sh/canvas-confetti")');
  });
});

describe('a build of an unchanged project', () => {
  it('compiles the same code twice', async () => {
    // The window loads no bundle equal to the one it holds, which keeps a
    // running script's state and spares it the load. Without a cache, that rests
    // on esbuild's output being the same for the same input.
    const { project } = await projectWithScript(scriptLogging('', "'SAME'"));
    const first = await buildScripts(registries, project);
    const second = await buildScripts(registries, project);

    expect(first.errors).toEqual([]);
    expect(second.code).toBe(first.code);
  });
});

/*
 * The project's `tsconfig.json` is its author's, and extends the one the editor
 * keeps in `.studio/`, which git does not hold. What esbuild makes of a class
 * field is the config's to say: a build on another machine would not be the
 * same bytes, and would warn of the missing file at every build.
 */
describe('a checkout, which has no `.studio/`', () => {
  it('compiles to the code of the project it is one of, and warns of nothing', async () => {
    const source = 'export default class Spin {\n  speed = 1;\n}\n';
    const { project } = await projectWithScript(source);
    await writeScriptTsconfig(project);
    const edited = await buildScripts(registries, project);
    const { project: checkout } = await projectWithScript(source);
    await cp(join(project, 'tsconfig.json'), join(checkout, 'tsconfig.json'));
    await cp(join(project, 'assets'), join(checkout, 'assets'), { recursive: true });

    const { code, errors, warnings } = await buildScripts(registries, checkout);

    expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
    const [mapped, same] = [code, edited.code].map((text) => text.replace(/\/\/# sourceMappingURL=.*/, ''));
    expect(mapped).toBe(same);
  });
});

describe("esbuild's binary", () => {
  it('is where esbuild installed it for this platform', () => {
    // A packaged app names this path under `app.asar.unpacked` for esbuild,
    // which would otherwise spawn it from inside the archive. An esbuild that
    // moves its binary fails here, rather than in an installed editor that
    // compiles no script.
    const esbuildMain = createRequire(import.meta.url).resolve('esbuild');
    const nodeModules = dirname(dirname(dirname(esbuildMain)));

    expect(existsSync(esbuildBinaryPath(nodeModules))).toBe(true);
  });

  it('is named for esbuild in a packaged app, where it is beside the archive, and nowhere else', async () => {
    expect(packagedBinary()).toBeNull();
    // What Electron says of itself, run from the sources too: its own folder,
    // with no app in it.
    const resources = await mkdtemp(join(tmpdir(), 'studio-resources-'));
    Reflect.set(process, 'resourcesPath', resources);
    onTestFinished(() => void Reflect.deleteProperty(process, 'resourcesPath'));
    expect(packagedBinary()).toBeNull();

    const binary = esbuildBinaryPath(join(resources, 'app.asar.unpacked', 'node_modules'));
    await mkdir(dirname(binary), { recursive: true });
    await writeFile(binary, '');
    expect(packagedBinary()).toBe(binary);
  });
});
