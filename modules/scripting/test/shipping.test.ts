import { basename, dirname } from 'node:path';
import { scriptKind } from '@three-studio/scripting/core';
import { describe, expect, it } from 'vitest';
import { projectWith } from '../../../packages/project/test/shipping';
import { builtFrom } from '../../project-build/test/building';
import { backendRegistries } from './backendRegistries';
import { buildScripts } from './buildScripts';

const registries = backendRegistries();
const BROKEN = { 'scripts/Spin.ts': 'export default class Broken {\n' };

/*
 * A build is published. The bundle Play compiles carries an inline source map —
 * every script's source, comments and all — and its module comments carried
 * paths from the editor's own working directory, which began with the
 * author's home folder.
 */
describe('what a published script bundle carries', () => {
  it('the code, and neither the sources nor a path off the author\'s disk', async () => {
    const shop = await projectWith(registries, {
      'scripts/Door.ts': '// a private note\nexport default class Door {}\n',
    });
    const { page, bundleOf } = await builtFrom(shop, registries);
    const { path, text } = await bundleOf(scriptKind.id);

    // At the path the manifest gives, named by its content as every file of the game is.
    expect(path).toMatch(/^scripts\.[0-9a-f]{8}\.js$/);
    // Asked ahead for as the tag that runs it asks: by another name for it, a browser downloads it twice.
    expect(page).toContain(`<link rel="preload" as="script" href="game/${path}" />`);
    expect(text).not.toContain('sourceMappingURL');
    expect(text).not.toContain('a private note');
    // Relative to the project, so it reads as the project does.
    expect(text).toContain('// assets/scripts/Door.ts');
    expect(text).not.toContain(basename(dirname(shop.project.path)));

    // Play keeps its map: a breakpoint there lands in the author's own file.
    expect((await buildScripts(registries, shop.project.path)).code).toContain('sourceMappingURL');
  });
});

describe('the scripts of a game a window launches', () => {
  it('are one classic script, under a name of their own', async () => {
    const { game } = await projectWith(registries, {
      'scripts/Spin.ts': "import { Behaviour } from '@three-studio/runtime';\nexport default class Spin extends Behaviour {}\n",
    });
    const { bundles } = await game();

    expect(bundles).toEqual([expect.objectContaining({ kind: 'script', fileName: 'scripts.js' })]);
    expect(bundles[0]?.text).toMatch(/^bundle\.scripts = \[/m);
  });
});

describe('a script that does not compile', () => {
  it('refuses an export and a launch, in the compiler’s words', async () => {
    const shop = await projectWith(registries, BROKEN);

    for (const refused of [() => builtFrom(shop, registries), shop.game]) await expect(refused()).rejects.toThrow(/^Scripts did not compile:\n.*Spin\.ts.*\n?/s);
  });
});
