import { cp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BUILD_LAYOUT,
  CACHE_DIR,
  PROJECT_FILE_NAME,
  assertDefined,
  decodeBuildManifest,
  decodeJson,
  fixedId,
  unwrap,
} from '@three-studio/core';
import { buildActiveProfile, buildProfiles } from '@three-studio/project-build/core';
import { describe, expect, it } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { contentsOf, write } from '../../../test/samples/commandLine';
import { buildingCommandLine, wholeBuildingProject } from './building';

/** The title of the build in a folder, which its profile gave it. */
const titleOf = async (out: string): Promise<string> => {
  const text = await readFile(join(out, ...BUILD_LAYOUT.manifest.split('/')), 'utf8');
  return unwrap(decodeBuildManifest(unwrap(decodeJson(text), 'build.json')), 'build.json').title;
};

const web = assertDefined(buildProfiles.default[0], 'the default profile');

describe('build', () => {
  it('exports the active profile into the folder it is given, and prints what is in it, and nothing else', async () => {
    const { registries, run, project, out, at, idOf, place } = await buildingCommandLine();
    samplesCore.activate(registries);
    await write(at('assets/textures/brick.png'), 'x');
    await place({ ...samplesCore.boxType.create(), imageId: await idOf('assets/textures/brick.png') });

    const { status, printed, said } = await run('build', project.path, '--out', out);

    expect(status).toBe(0);
    expect(Object.keys(await contentsOf(out))).toEqual(expect.arrayContaining(['index.html', 'files.json']));
    // What was asked for, whole and alone: a program reads it off stdout.
    expect(printed).toHaveLength(1);
    expect(assertDefined(printed[0], 'the report').split('\n').map((line) => line.replace(/ {2,}/, ' '))).toEqual([
      'Profile Web (web)',
      `Folder ${out}`,
      'Scenes 1',
      'Assets 1',
      '',
      expect.stringMatching(/^(Player|Scenes) /),
      expect.stringMatching(/^(Player|Scenes) /),
      'Textures 1 B',
      expect.stringMatching(/^-+$/),
      expect.stringMatching(/^Total /),
    ]);
    // Each step once, as it begins.
    expect(said).toEqual([
      'Locating the player',
      'Reading the project',
      'Reading assets',
      'Writing the build',
      'Done',
    ]);
  });

  it('says of each module of the player the build carries what asked for it', async () => {
    const { registries, run, project, out, place } = await buildingCommandLine();
    samplesCore.activate(registries);
    await place(samplesCore.beaconType.create());

    const { printed } = await run('build', project.path, '--out', out);

    expect(printed.join().split('\n').slice(-2)).toEqual(['', 'sparks  a scene or a prefab holds a sample.beacon']);
  });

  it('exports the profile it is given the id of', async () => {
    const { run, project, out } = await buildingCommandLine();
    await project.setSettings({ [buildProfiles.id]: [web, { ...web, id: 'itch', name: 'Itch page', title: 'On itch' }] });

    const { status, printed } = await run('build', project.path, '--out', out, '--profile', 'itch');

    expect(status).toBe(0);
    expect(printed.join()).toContain('Itch page (itch)');
    expect(await titleOf(out)).toBe('On itch');
  });

  it('names what it could not read, what had no sidecar and what a scene lacks, and builds the rest', async () => {
    const { registries, run, project, out, at, place } = await buildingCommandLine();
    samplesCore.activate(registries);
    await write(at('scenes/half.scene.json'), '{ "id": ');
    await write(at('assets/textures/old.png'), 'x');
    await write(at('assets/textures/old.png.meta.json'), JSON.stringify({ version: 1 }));
    await write(at('assets/textures/brick.png'), 'x');
    await place({ ...samplesCore.relayType.create(), tuningId: fixedId('asset', 'tuning-gone') });

    const { status, said } = await run('build', project.path, '--out', out);
    const warnings = said.filter((text) => text.startsWith('Warning: '));

    expect(status).toBe(0);
    expect(warnings).toEqual([
      expect.stringMatching(/^Warning: scenes\/half\.scene\.json could not be read:\n {2}\S/),
      expect.stringMatching(/^Warning: assets\/textures\/old\.png\.meta\.json could not be read:\n {2}version: written in format 1/),
      'Warning: assets/textures/brick.png had no sidecar and was given a new id: commit its .meta.json.',
      'Warning: Asset tuning-gone is referenced by a scene but is not in the project.',
    ]);
    // The scene first, since it can be why the export then refuses.
    expect(said.indexOf(assertDefined(warnings[0], 'the scene'))).toBeLessThan(said.indexOf('Locating the player'));

    // It has one now, for a commit to take.
    expect((await run('build', project.path, '--out', out)).said.join('\n')).not.toContain('no sidecar');
  });

  it('refuses a project none of whose scenes can be read, with why', async () => {
    const { run, project, out, at } = await buildingCommandLine();
    await write(at('scenes/main.scene.json'), '<<<<<<< HEAD');

    const { status, said } = await run('build', project.path, '--out', out);

    expect(status).toBe(1);
    expect(said).toEqual([expect.stringMatching(/^Error: This project has no scenes\.\n {2}scenes\/main\.scene\.json\n {2}\S/)]);
  });
});

describe('a build refused', () => {
  /** A project already built, whose build has to be whole after whatever is refused. */
  async function built() {
    const cli = await buildingCommandLine();
    samplesCore.activate(cli.registries);
    samplesProject.activate(cli.registries);
    await write(cli.at('assets/programs/Spin.program'), 'turn');
    await cli.place({ ...samplesCore.runnerType.create(), programId: await cli.idOf('assets/programs/Spin.program') });
    expect((await cli.run('build', cli.project.path, '--out', cli.out)).status).toBe(0);
    const before = await contentsOf(cli.out);
    /** Refused with status 1, in words said and nothing printed, the folder as it was. */
    const refuses = async (words: string, ...args: string[]) => {
      const { status, printed, said } = await cli.run('build', cli.project.path, ...args);
      expect(status).toBe(1);
      expect(printed).toEqual([]);
      expect(said.at(-1)).toMatch(/^Error: /);
      expect(said.at(-1)).toContain(words);
      expect(await contentsOf(cli.out)).toEqual(before);
    };
    return { ...cli, refuses };
  }

  it('is for a profile the project does not have, with those it has', async () => {
    const { refuses, out } = await built();
    await refuses('No build profile "itch". This project has web ("Web").', '--out', out, '--profile', 'itch');
  });

  it('is for a folder that holds something else, and for the project itself', async () => {
    const { refuses, project, out } = await built();
    const site = join(out, '..', 'site');
    await write(join(site, 'index.html'), 'a site of its own');

    await refuses('already holds index.html', '--out', site);
    expect(await contentsOf(site)).toEqual({ 'index.html': 'a site of its own' });
    await refuses('is the project itself', '--out', project.path);
    expect(Object.keys(await contentsOf(project.path))).not.toContain('index.html');
  });

  it('is for a project of another format, and for a folder that holds none', async () => {
    const { refuses, run, at, out } = await built();
    await write(at(PROJECT_FILE_NAME), JSON.stringify({ version: 1, name: 'Races' }));

    await refuses('version: written in format 1', '--out', out);
    const { status, said } = await run('build', join(out, 'nothing'), '--out', out);
    expect([status, said.join()]).toEqual([1, expect.stringContaining('No project.json found')]);
  });

  it('is for what a kind refuses of its files, by its place', async () => {
    const { refuses, at, out } = await built();
    await write(at('assets/programs/Spin.program'), 'turn\nwrong foot');

    await refuses('Programs did not compile:\n  assets/programs/Spin.program:2 — wrong foot', '--out', out);
  });
});

describe('check', () => {
  it('changes nothing of the build made after it', async () => {
    const { project, run, out } = await wholeBuildingProject();
    const checkouts = ['one', 'other'].map((name) => join(out, '..', name));
    for (const checkout of checkouts) await cp(project.path, checkout, { recursive: true, filter: (path) => !path.endsWith(CACHE_DIR) });
    const [checked = '', unchecked = ''] = checkouts;

    expect((await run('check', checked)).status).toBe(0);

    for (const checkout of checkouts) expect((await run('build', checkout, '--out', `${checkout}-out`)).status).toBe(0);
    expect(await contentsOf(`${checked}-out`)).toEqual(await contentsOf(`${unchecked}-out`));
  });

  it.each<[what: string, broken: (cli: Awaited<ReturnType<typeof wholeBuildingProject>>) => Promise<unknown>, found: readonly unknown[]]>([
    [
      'a scene of a build profile that is not there, for each profile',
      ({ at }) => rm(at('scenes/Yard.scene.json')),
      [
        expect.stringMatching(/^Error: project\.json names the scene \S+ in the build profile "Web", which is not in the project\.$/),
        expect.stringMatching(/^Error: project\.json names the scene \S+ in the build profile "Everything", which is not in the project\.$/),
      ],
    ],
    [
      'an active build profile that is not there',
      ({ project }) => project.setSettings({ [buildActiveProfile.id]: 'itch' }),
      ['Error: No build profile "itch". This project has web ("Web"), all ("Everything").'],
    ],
  ])('finds %s', async (_what, broken, found) => {
    const cli = await wholeBuildingProject();
    await broken(cli);

    const { status, printed, said } = await cli.run('check', cli.project.path);

    expect([status, said]).toEqual([1, []]);
    expect(printed.slice(0, -1)).toEqual(found);
  });
});
