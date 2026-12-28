import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BUILD_LAYOUT,
  ENGINE_VERSION,
  PROJECT_FILE_NAME,
  assertDefined,
  buildProfiles,
  decodeBuildManifest,
  decodeJson,
  fixedId,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { commandLine, contentsOf, write } from './commandLine';

/** The title of the build in a folder, which its profile gave it. */
const titleOf = async (out: string): Promise<string> => {
  const text = await readFile(join(out, ...BUILD_LAYOUT.manifest.split('/')), 'utf8');
  return unwrap(decodeBuildManifest(unwrap(decodeJson(text), 'build.json')), 'build.json').title;
};

const web = assertDefined(buildProfiles.default[0], 'the default profile');

describe('build', () => {
  it('exports the active profile into the folder it is given, and prints what is in it, and nothing else', async () => {
    const { registries, run, project, out, at, idOf, place } = await commandLine();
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
      'Scanning assets',
      'Reading assets',
      'Compiling',
      'Reading the player',
      'Writing the build',
      'Done',
    ]);
  });

  it('says of each module of the player the build carries what asked for it', async () => {
    const { registries, run, project, out, place } = await commandLine();
    samplesCore.activate(registries);
    await place(samplesCore.beaconType.create());

    const { printed } = await run('build', project.path, '--out', out);

    expect(printed.join().split('\n').slice(-2)).toEqual(['', 'sparks  a scene or a prefab holds a sample.beacon']);
  });

  it('exports the profile it is given the id of', async () => {
    const { run, project, out } = await commandLine();
    await project.setSettings({ [buildProfiles.id]: [web, { ...web, id: 'itch', name: 'Itch page', title: 'On itch' }] });

    const { status, printed } = await run('build', project.path, '--out', out, '--profile', 'itch');

    expect(status).toBe(0);
    expect(printed.join()).toContain('Itch page (itch)');
    expect(await titleOf(out)).toBe('On itch');
  });

  it('names what it could not read, what had no sidecar and what a scene lacks, and builds the rest', async () => {
    const { registries, run, project, out, at, place } = await commandLine();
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
    const { run, project, out, at } = await commandLine();
    await write(at('scenes/main.scene.json'), '<<<<<<< HEAD');

    const { status, said } = await run('build', project.path, '--out', out);

    expect(status).toBe(1);
    expect(said).toEqual([expect.stringMatching(/^Error: This project has no scenes\.\n {2}scenes\/main\.scene\.json\n {2}\S/)]);
  });
});

describe('a build refused', () => {
  /** A project already built, whose build has to be whole after whatever is refused. */
  async function built() {
    const cli = await commandLine();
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

describe('a command badly written', () => {
  it.each([
    ['no command', [], 'No command given.'],
    ['a command there is not', ['package', '.'], '"package" is not a command.'],
    ['no project', ['build', '--out', 'x'], 'build takes the folder of a project.'],
    ['no folder', ['build', '.'], 'build takes --out, the folder to write the build into.'],
    // What a variable nobody set leaves: it would have been the folder the command is run in.
    ['a folder with nothing in its name', ['build', '.', '--out', ''], 'build takes --out, the folder to write the build into.'],
    ['a word too many', ['build', '.', 'dist', '--out', 'x'], '"dist" is one word too many.'],
    ['an option of another command', ['check', '.', '--out', 'x'], '--out and --profile are for build.'],
    ['no folder of a build', ['verify'], 'verify takes the folder of a build.'],
    ['an option there is not', ['build', '.', '--output', 'x'], "Unknown option '--output'"],
    ['an option with no value', ['build', '.', '--out'], "Option '--out <value>' argument missing"],
  ])('is said with how to write it, status 2: %s', async (_what, args, words) => {
    const { run } = await commandLine();

    const { status, printed, said } = await run(...args);

    expect(status).toBe(2);
    expect(printed).toEqual([]);
    expect(said.join('\n')).toContain(words);
    expect(said.join('\n')).toContain('build <project> --out <folder> [--profile <id>]');
  });

  it('is not one that asks how, or which version this is: both are printed', async () => {
    const { run } = await commandLine();

    const help = await run('--help');
    expect(help).toMatchObject({ status: 0, said: [] });
    expect(help.printed.join()).toContain('build <project> --out <folder> [--profile <id>]');
    expect(await run('build', '--help')).toEqual(help);
    expect(await run('--version')).toEqual({ status: 0, printed: [ENGINE_VERSION], said: [] });
  });
});
