import { describe, expect, it } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { BundleRefused } from '../src/index';
import { builtInRegistries } from './registries';
import { projectWith } from './shipping';

/*
 * A kind whose assets ship as one file, as a project's scripts do. Its own part
 * makes that file, and alone knows what may go wrong with it: the project hands
 * it its assets, and passes on what it said.
 */

const registries = builtInRegistries();
samplesCore.activate(registries);
samplesProject.activate(registries);
const { programKind } = samplesCore;

/** An open project that holds these programs, by name. */
async function projectOf(programs: Readonly<Record<string, string>>) {
  const pathOf = (name: string): string => `programs/${name}.program`;
  const files = Object.entries(programs).map(([name, text]) => [pathOf(name), text]);
  const { project, put, exported, game } = await projectWith(registries, Object.fromEntries(files));
  return {
    project,
    exported,
    game,
    put: (name: string, text: string) => put(pathOf(name), text),
    /** The names of the programs this text holds, in its order. */
    async namesIn(text: string): Promise<string[]> {
      const { manifest } = await project.listAssets();
      const named = new Map(manifest.assets.map(({ id, name }) => [String(id), name]));
      return Object.keys(JSON.parse(text)).map((id) => named.get(id) ?? id);
    },
  };
}

describe('the assets a kind’s one file is made of', () => {
  it('come in the order of their paths, whatever the session did before', async () => {
    const { project, put, exported, game, namesIn } = await projectOf({ Loop: 'run', walk: 'run' });
    // Made in the session, a file is listed after every other until the project
    // is opened again: the build of an editor and the one of a checkout would
    // not be the same bytes.
    await project.listAssets();
    await project.writeAssets(() => put('Able', 'run'));
    const { manifest } = await project.listAssets();
    expect(manifest.assets.map(({ name }) => name)).toEqual(['Loop', 'walk', 'Able']);

    expect((await project.assetsOf(programKind.id)).map(({ name }) => name)).toEqual(['Able', 'Loop', 'walk']);
    const { text } = await (await exported()).bundleOf(programKind.id);
    expect(await namesIn(text)).toEqual(['Able', 'Loop', 'walk']);
    const { bundles } = await game();
    expect(await namesIn(bundles.find(({ fileName }) => fileName === 'programs.json')?.text ?? '{}')).toEqual(['Able', 'Loop', 'walk']);
  });

  it('are what the folder holds when they are asked for, of that kind alone', async () => {
    const { project, put } = await projectOf({ Loop: 'run' });
    await project.listAssets();
    await put('Outside', 'run');

    expect((await project.assetsOf(programKind.id)).map(({ name }) => name)).toEqual(['Loop', 'Outside']);
    expect(await project.assetsOf(samplesCore.signalKind.id)).toEqual([]);
  });
});

describe('what a kind says of its one file', () => {
  const broken = { Loop: 'run\nwrong turn', walk: 'wrong foot\nodd step' };
  const faults = ['assets/programs/Loop.program:2 — wrong turn', 'assets/programs/walk.program:1 — wrong foot'];

  it('refuses an export and a launched game in its own words, every fault told', async () => {
    const { exported, game } = await projectOf(broken);

    for (const refused of [exported, game]) {
      const cause: unknown = await refused().catch((thrown: unknown) => thrown);
      expect(cause).toBeInstanceOf(BundleRefused);
      expect(cause).toMatchObject({ message: ['Programs did not compile:', ...faults].join('\n'), faults });
    }
  });

  it('is in the report of the export it did not stop', async () => {
    const { exported } = await projectOf({ Loop: 'run', walk: 'run\nodd step' });

    expect((await exported()).warnings).toEqual(['assets/programs/walk.program:2 — odd step']);
  });
});
