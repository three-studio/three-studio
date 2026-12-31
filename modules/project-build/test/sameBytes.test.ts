import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openProject } from '@three-studio/project';
import { verifyBuild } from '@three-studio/project-build/backend';
import { describe, expect, it } from 'vitest';
import { write } from '../../../test/samples/commandLine';
import { shippedIn, wholeBuildingProject } from './building';

/*
 * What a CI builds is the build its author made and looked at, to the byte.
 * Otherwise every file is under another name in every visitor's cache, and
 * nobody can tell a difference that does not matter from one that does.
 *
 * What could tell them apart is where the project is, the order its folders are
 * read in, what its cache holds, and the session it was exported from. The two
 * builds below differ by all four.
 */

describe('a project exported by the editor, and its checkout built by the command line', () => {
  const always = [
    'files.json',
    'game/assets/images/brick.png',
    'game/assets/signals/beep.signal',
    'game/assets/signals/chime.signal',
    'game/assets/signals/drone.signal',
    'game/assets/signals/gate.signal',
    'game/build.json',
    'game/programs.json',
    'game/scenes/hud.json',
    'game/scenes/loading.json',
    'game/scenes/main.json',
    'game/scenes/yard.json',
    'index.html',
    'player/main.js',
    // One of the player's two modules: the other is in neither.
    'player/sparks.js',
  ];

  it.each([
    ['its active profile', [], always],
    ['a profile that ships every asset', ['--profile', 'all'], [...always, 'game/assets/images/spare.png']],
  ])('are the same bytes: %s', async (_what, chosen, shipped) => {
    const { project, registries, buildOpen, buildCheckout, out } = await wholeBuildingProject();

    // The editor's, from a session that did two things before it: a program made
    // in a session is listed after every other until the project is opened
    // again, and a renamed folder keeps the place it had.
    const session = await openProject({ registries, onAssetsChanged: () => undefined }, project.path);
    await session.listAssets();
    await session.writeAssets(() => write(join(session.path, 'assets/programs/Able.program'), 'wait'));
    await session.renameAssetFolder('textures', 'images');
    await buildOpen(session, chosen[1] ?? null);

    const { built, copies } = await buildCheckout(...chosen);

    const list = await readFile(join(built, 'files.json'), 'utf8');
    expect(list).toBe(await readFile(join(out, 'files.json'), 'utf8'));
    expect(await verifyBuild(out)).toMatchObject({ ok: true });
    expect(await verifyBuild(built)).toMatchObject({ ok: true });

    // Of all of the project, its copy made on the way: neither build is the same for want of something in both.
    expect(await shippedIn(built)).toEqual([...shipped].sort());
    expect(copies).toEqual([expect.stringMatching(/\.png$/)]);
  });
});
