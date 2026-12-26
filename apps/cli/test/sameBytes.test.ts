import { cp, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { CACHE_DIR } from '@three-studio/core';
import { openProject, verifyBuild } from '@three-studio/project';
import { describe, expect, it } from 'vitest';
import { contentsOf, write } from './commandLine';
import { wholeProject } from './wholeProject';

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
    'game/assets/models/Heavy.glb',
    // In a folder named by the content of the four: their names are written in the model.
    'game/assets/models/Tri/Tri/Tri.bin',
    'game/assets/models/Tri/Tri/Tri.gltf',
    'game/assets/models/Tri/Tri/maps/albedo.png',
    'game/assets/models/Tri/Tri/maps/rough.png',
    'game/assets/signals/beep.signal',
    'game/assets/signals/drone.signal',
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
    [
      'a profile that ships every asset',
      ['--profile', 'all'],
      // An image beside a model is an asset too, and ships as one.
      [...always, 'game/assets/images/spare.png', 'game/assets/models/Tri/maps/albedo.png', 'game/assets/models/Tri/maps/rough.png'],
    ],
  ])('are the same bytes: %s', async (_what, chosen, shipped) => {
    const { project, registries, playerRoots, run, out } = await wholeProject();

    // The editor's, from a session that did two things before it: a program made
    // in a session is listed after every other until the project is opened
    // again, and a renamed folder keeps the place it had.
    const session = await openProject({ registries, playerRoots, onAssetsChanged: () => undefined }, project.path);
    await session.listAssets();
    await session.writeAssets(() => write(join(session.path, 'assets/programs/Able.program'), 'wait'));
    await session.renameAssetFolder('textures', 'images');
    await session.exportBuild(await session.buildProfile(chosen[1] ?? null), out, () => undefined);

    // The command line's, from what git keeps of it, in another place.
    const checkout = join(out, '..', 'runner', 'work');
    await cp(project.path, checkout, { recursive: true, filter: (path) => basename(path) !== CACHE_DIR });
    const built = join(checkout, '..', 'out');
    expect((await run('build', checkout, '--out', built, ...chosen)).status).toBe(0);

    const list = await readFile(join(built, 'files.json'), 'utf8');
    expect(list).toBe(await readFile(join(out, 'files.json'), 'utf8'));
    expect(await verifyBuild(out)).toMatchObject({ ok: true });
    expect(await verifyBuild(built)).toMatchObject({ ok: true });

    // Of all of the project, its two copies made on the way: neither build is the same for want of something in both.
    const names = Object.keys(await contentsOf(built)).map((path) => path.replace(/\.[0-9a-f]{8}(?=[./])/, ''));
    expect(names.sort()).toEqual([...shipped].sort());
    const copies = Object.keys(await contentsOf(join(checkout, CACHE_DIR, 'imported')));
    expect(copies.map((path) => path.replace(/^.*\./, '')).sort()).toEqual(['glb', 'png']);
  });
});
