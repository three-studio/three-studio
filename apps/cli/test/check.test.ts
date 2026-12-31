import { cp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CACHE_DIR,
  PROJECT_CATEGORY,
  buildActiveProfile,
  checked,
  checks,
  defineSetting,
  fixedId,
  isRecord,
  missingScene,
  nullable,
  type SchemaField,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { contentsOf, write } from './commandLine';
import { wholeProject } from './wholeProject';

/** Rewrites a JSON file of the project as someone would by hand: its text, one part of it replaced. */
async function edited(file: string, from: string | RegExp, to: string): Promise<void> {
  const text = await readFile(file, 'utf8');
  const changed = text.replace(from, to);
  expect(changed).not.toBe(text);
  await write(file, changed);
}

type Whole = Awaited<ReturnType<typeof wholeProject>>;

describe('check', () => {
  it('says what a setting it has never heard of names and the project lacks', async () => {
    const { registries, project, run } = await wholeProject();
    const field = { type: 'custom', label: 'Lobby', default: null, decode: checked(nullable(checks.sceneId)) } as const satisfies SchemaField;
    const lobby = defineSetting({
      id: fixedId('setting', 'arcade.lobby'),
      scope: 'project',
      category: PROJECT_CATEGORY,
      field,
      missing: (id, { scenes }) => (id === null ? [] : missingScene(scenes, id, 'as its lobby')),
    });
    registries.settings.register(lobby);
    expect((await run('check', project.path)).status).toBe(0);

    await project.setSettings({ [lobby.id]: fixedId('scene', 'lobby') });

    const { status, printed } = await run('check', project.path);
    expect(status).toBe(1);
    expect(printed[0]).toBe('Error: project.json names the scene lobby as its lobby, which is not in the project.');
  });

  it('finds nothing in a whole project, makes no copy of an asset, and changes nothing of the build made after it', async () => {
    const { project, run, out } = await wholeProject();
    const checkouts = ['one', 'other'].map((name) => join(out, '..', name));
    for (const checkout of checkouts) await cp(project.path, checkout, { recursive: true, filter: (path) => !path.endsWith(CACHE_DIR) });
    const [checked = '', unchecked = ''] = checkouts;

    expect(await run('check', checked)).toEqual({ status: 0, printed: ['4 scenes, 10 assets, 2 programs: no error.'], said: [] });
    expect(await contentsOf(join(checked, CACHE_DIR, 'imported'))).toEqual({});

    for (const checkout of checkouts) expect((await run('build', checkout, '--out', join(checkout, '..', `${checkout}-out`))).status).toBe(0);
    expect(await contentsOf(`${checked}-out`)).toEqual(await contentsOf(`${unchecked}-out`));
  });

  it.each<[what: string, broken: (cli: Whole) => Promise<unknown>, found: readonly (string | RegExp)[]]>([
    [
      'a scene it cannot read whole, which opening the project would not say',
      ({ at }) => edited(at('scenes/Yard.scene.json'), '"strength": 1', '"strength": "loud"'),
      [/^Error: scenes\/Yard\.scene\.json could not be read:\n {2}components\.\S+strength: expected a finite number/],
    ],
    [
      'a scene file that is no scene',
      ({ at }) => write(at('scenes/half.scene.json'), '{ "id": '),
      [/^Error: scenes\/half\.scene\.json could not be read:\n {2}\S/],
    ],
    [
      'two scene files of one id, the second of which nothing can name',
      ({ at }) => cp(at('scenes/Yard.scene.json'), at('scenes/Yard copy.scene.json')),
      ['Error: scenes/Yard.scene.json holds the id of scenes/Yard copy.scene.json, so nothing can name it.'],
    ],
    [
      'a sidecar of another format',
      ({ at }) => edited(at('assets/textures/spare.png.meta.json'), /"version": \d+/, '"version": 1'),
      [/^Error: assets\/textures\/spare\.png\.meta\.json could not be read:\n {2}version: written in format 1/],
    ],
    [
      'a document it cannot read',
      ({ at }) => edited(at('assets/tunings/Slow.tuning.json'), '"gain": 1', '"gain": "loud"'),
      [/^Error: assets\/tunings\/Slow\.tuning\.json could not be read:\n {2}\S*gain: /],
    ],
    [
      'an asset a scene names through a prefab, that is not there',
      async ({ at }) => {
        await rm(at('assets/textures/brick.png'));
        await rm(at('assets/textures/brick.png.meta.json'));
      },
      [/^Error: scenes\/main\.scene\.json names the asset \S+, which is not in the project\.$/],
    ],
    [
      'the asset a scene names through a prefab and the document it links, that is not there',
      async ({ at }) => {
        await rm(at('assets/signals/drone.signal'));
        await rm(at('assets/signals/drone.signal.meta.json'));
      },
      [/^Error: scenes\/main\.scene\.json names the asset \S+, which is not in the project\.$/],
    ],
    [
      'a loading scene that is not there',
      ({ at }) => rm(at('scenes/Loading.scene.json')),
      [/^Error: project\.json names the scene \S+ as its loading scene, which is not in the project\.$/],
    ],
    [
      'a persistent scene that is not there',
      ({ at }) => rm(at('scenes/Hud.scene.json')),
      [/^Error: project\.json names the scene \S+ as a persistent scene, which is not in the project\.$/],
    ],
    [
      'a scene of a build profile that is not there, for each profile',
      ({ at }) => rm(at('scenes/Yard.scene.json')),
      [
        /^Error: project\.json names the scene \S+ in the build profile "Web", which is not in the project\.$/,
        /^Error: project\.json names the scene \S+ in the build profile "Everything", which is not in the project\.$/,
      ],
    ],
    [
      'a start scene that is not there',
      ({ at }) => edited(at('project.json'), /"startScene": "[^"]+"/, '"startScene": "scene-gone"'),
      ['Error: project.json names the scene scene-gone as its start scene, which is not in the project.'],
    ],
    [
      'an active build profile that is not there',
      ({ project }) => project.setSettings({ [buildActiveProfile.id]: 'itch' }),
      ['Error: No build profile "itch". This project has web ("Web"), all ("Everything").'],
    ],
    [
      'what a module’s kind refuses of its files as it makes one of them, fault by fault',
      ({ at }) => write(at('assets/programs/Bob.program'), 'wrong turn\nrun\nwrong foot'),
      ['Error: assets/programs/Bob.program:1 — wrong turn', 'Error: assets/programs/Bob.program:3 — wrong foot'],
    ],
  ])('finds %s', async (_what, broken, found) => {
    const cli = await wholeProject();
    await broken(cli);

    const { status, printed, said } = await cli.run('check', cli.project.path);

    expect(status).toBe(1);
    expect(said).toEqual([]);
    expect(printed.slice(0, -1)).toEqual(found.map((words) => (typeof words === 'string' ? words : expect.stringMatching(words))));
    expect(printed.at(-1)).toMatch(new RegExp(`: ${found.length} errors?\\.$`));
  });

  it('warns of a component it does not know, of an asset with no sidecar and of what a kind says of its files, and finds the project whole', async () => {
    const { run, project, at } = await wholeProject();
    const file = at('scenes/Yard.scene.json');
    const scene: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isRecord(scene) || !isRecord(scene['entities']) || !isRecord(scene['components']) || !isRecord(scene['componentVersions'])) {
      throw new Error('not a scene');
    }
    const [entityId = ''] = Object.keys(scene['entities']);
    scene['components']['sparks.emitter'] = { [entityId]: { spark: { id: 'spark', type: 'sparks.emitter' } } };
    scene['componentVersions']['sparks.emitter'] = 1;
    await write(file, JSON.stringify(scene));
    await write(at('assets/programs/Bob.program'), 'run\nodd step');
    await rm(at('assets/textures/spare.png.meta.json'));

    expect(await run('check', project.path)).toEqual({
      status: 0,
      printed: [
        'Warning: scenes/Yard.scene.json uses sparks.emitter, which this version does not know: nothing of it is checked.',
        'Warning: assets/textures/spare.png had no sidecar and was given a new id: commit its .meta.json.',
        'Warning: assets/programs/Bob.program:2 — odd step',
        '4 scenes, 10 assets, 2 programs: no error, 3 warnings.',
      ],
      said: [],
    });
  });

  it('refuses what is no project, or a project of another format, as a build does', async () => {
    const { run, project, at, out } = await wholeProject();
    expect(await run('check', out)).toMatchObject({ status: 1, printed: [], said: [expect.stringContaining('No project.json found')] });
    await write(at('project.json'), JSON.stringify({ version: 1, name: 'Races' }));
    expect(await run('check', project.path)).toMatchObject({ status: 1, printed: [], said: [expect.stringContaining('version: written in format 1')] });
  });
});
