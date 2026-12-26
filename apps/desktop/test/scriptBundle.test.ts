import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { SourceMap } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASSETS_DIR, assertDefined } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { buildScripts } from '../../../packages/project/test/scripts';
import { loadedInPage, scriptPage } from '../../../packages/runtime/test/scriptPage';
import { builtInRegistries } from './registries';

/*
 * A project's scripts, compiled as Play compiles them and loaded as a page
 * loads them: by a `<script>`, as one classic script. A module is what a page
 * never frees, and each edited script left one behind.
 *
 * So what a module gave its author has to hold without one: names of one's own,
 * strict mode, an `await` at the top, an error on the author's own line.
 */

/** The bundle of these scripts, by file name, each given `Behaviour`. */
async function compiled(sources: Readonly<Record<string, string>>): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'studio-bundle-'));
  const folder = join(project, ASSETS_DIR, 'scripts');
  await mkdir(folder, { recursive: true });
  for (const [name, source] of Object.entries(sources)) {
    await writeFile(join(folder, name), `import { Behaviour } from '@three-studio/runtime';\n${source}\n`, 'utf8');
  }
  const { code, errors } = await buildScripts(builtInRegistries(), project);
  expect(errors).toEqual([]);
  return code;
}

/** What the one script of a bundle holds as its static `seen`. */
async function seenBy(source: string): Promise<unknown> {
  const [door] = [...(await loadedInPage(await compiled({ 'Door.ts': source }))).classes.values()];
  return Reflect.get(assertDefined(door, 'the class of Door.ts'), 'seen');
}

describe('a compiled bundle, loaded by a page', () => {
  it('gives its classes, a helper left out, and leaves nothing of itself on the page', async () => {
    const code = await compiled({
      'Door.ts': 'export default class Door extends Behaviour {}',
      'Gate.ts': 'export default class Gate extends Behaviour {}',
      'lerp.ts': 'export default function lerp(): typeof Behaviour { return Behaviour; }',
    });
    const page = scriptPage();

    const { classes } = await loadedInPage(code, page);

    expect([...classes.values()].map(({ name }) => name)).toEqual(['Door', 'Gate']);
    expect(page.tags.size).toBe(0);
    // What holds the bundle's code from then on is the game that runs it.
    expect(Object.keys(Object(Reflect.get(globalThis, '__STUDIO_SCRIPT_API__')))).toEqual(['version', 'Behaviour']);
  });

  it('waits for a script that awaits as it loads', async () => {
    expect(
      await seenBy(`const table = await new Promise<number>((resolve) => setTimeout(() => resolve(4), 5));
export default class Door extends Behaviour { static seen = table; }`),
    ).toBe(4);
  });

  it('leaves the author’s names alone, those the bundle uses itself among them', async () => {
    expect(
      await seenBy(`const bundle = 1;
const scripts = 2;
const api = 3;
export default class Door extends Behaviour { static seen = [bundle, scripts, api]; }`),
    ).toEqual([1, 2, 3]);
  });

  it('runs its scripts strict, as a module’s code is', async () => {
    expect(
      await seenBy(`function caller(this: unknown): unknown { return this; }
export default class Door extends Behaviour { static seen = [caller(), this === undefined]; }`),
    ).toEqual([undefined, false]);
  });

  it('is refused when a script throws as it loads, in that script’s words', async () => {
    const code = await compiled({
      'Door.ts': `export default class Door extends Behaviour {}\nthrow new Error('No key for this door.');`,
    });
    const page = scriptPage();

    await expect(loadedInPage(code, page)).rejects.toThrow('No key for this door.');
    expect(page.tags.size).toBe(0);
  });

  it('leads each line to the author’s own', async () => {
    const code = await compiled({
      'Door.ts': `export default class Door extends Behaviour {
  onStart(): void {
    this.log('THE LINE');
  }
}`,
    });
    const [, map] = assertDefined(/sourceMappingURL=data:application\/json;base64,(.+)/.exec(code), 'the source map');
    const lines = code.split('\n');
    const line = lines.findIndex((text) => text.includes('THE LINE'));

    const found = new SourceMap(JSON.parse(Buffer.from(assertDefined(map, 'its text'), 'base64').toString('utf8')))
      .findEntry(line, assertDefined(lines[line], 'the line').indexOf('this.log'));

    expect(found).toMatchObject({ originalLine: 3, originalColumn: 4 });
    expect(Reflect.get(found, 'originalSource')).toMatch(/assets\/scripts\/Door\.ts$/);
  });
});
