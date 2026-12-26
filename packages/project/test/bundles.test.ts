import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  BUILD_LAYOUT,
  LAUNCH_SNAPSHOT_VERSION,
  assertDefined,
  decodeBuildManifest,
  decodeJson,
  decodeScene,
  encodeLaunchSnapshot,
  receiveLaunch,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { BundleRefused, createProject } from '../src/index';
import { builtInRegistries } from './registries';

/*
 * A kind whose assets ship as one file, as a project's scripts do. Its own part
 * makes that file, and alone knows what may go wrong with it: the project hands
 * it its assets, and passes on what it said.
 */

const registries = builtInRegistries();
samplesCore.activate(registries);
samplesProject.activate(registries);
const { programKind } = samplesCore;

/** An open project that holds these programs, by name, and what an export and a launch make of them. */
async function projectWith(programs: Readonly<Record<string, string>>) {
  const root = await mkdtemp(join(tmpdir(), 'studio-bundles-'));
  await mkdir(join(root, 'web-template', 'player'), { recursive: true });
  await writeFile(join(root, 'web-template', 'index.html'), '<!doctype html>\n<html><head><title>Player</title></head><body></body></html>\n');
  await writeFile(join(root, 'web-template', 'player', 'main.js'), '// the player');
  const project = await createProject({ registries, playerRoots: [root], onAssetsChanged: () => undefined }, 'Races', root);
  const put = async (name: string, text: string): Promise<void> => {
    const file = join(project.path, ASSETS_DIR, 'programs', `${name}.program`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
  };
  for (const [name, text] of Object.entries(programs)) await put(name, text);

  return {
    project,
    put,
    /** The export's report, and the text of the programs' file in it. */
    async exported() {
      const out = join(root, 'out');
      const { warnings } = await project.exportBuild(await project.buildProfile(null), out, () => undefined);
      const json = await readFile(join(out, BUILD_LAYOUT.manifest), 'utf8');
      const build = unwrap(decodeBuildManifest(unwrap(decodeJson(json), 'build.json')), 'build.json');
      const file = assertDefined(build.bundles[programKind.id], 'the programs in the build');
      return { warnings, text: await readFile(join(out, BUILD_LAYOUT.game, file), 'utf8') };
    },
    async launched() {
      const { scenes, sceneJson, project: file } = await project.load(null);
      const { id, name } = assertDefined(scenes[0], 'the project’s scene');
      const scene = unwrap(decodeScene(registries, sceneJson), 'Scene file');
      const snapshot = { version: LAUNCH_SNAPSHOT_VERSION, entry: { id, name, scene }, libraries: new Map(), settings: file.settings } as const;
      return project.prepareLaunch(receiveLaunch(registries, encodeLaunchSnapshot(registries, snapshot)));
    },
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
    const { project, put, exported, launched, namesIn } = await projectWith({ Loop: 'run', walk: 'run' });
    // Made in the session, a file is listed after every other until the project
    // is opened again: the build of an editor and the one of a checkout would
    // not be the same bytes.
    await project.listAssets();
    await project.writeAssets(() => put('Able', 'run'));
    const { manifest } = await project.listAssets();
    expect(manifest.assets.map(({ name }) => name)).toEqual(['Loop', 'walk', 'Able']);

    expect((await project.assetsOf(programKind.id)).map(({ name }) => name)).toEqual(['Able', 'Loop', 'walk']);
    expect(await namesIn((await exported()).text)).toEqual(['Able', 'Loop', 'walk']);
    const { bundles } = await launched();
    expect(await namesIn(bundles.get('programs.json') ?? '{}')).toEqual(['Able', 'Loop', 'walk']);
  });

  it('are what the folder holds when they are asked for, of that kind alone', async () => {
    const { project, put } = await projectWith({ Loop: 'run' });
    await project.listAssets();
    await put('Outside', 'run');

    expect((await project.assetsOf(programKind.id)).map(({ name }) => name)).toEqual(['Loop', 'Outside']);
    expect(await project.assetsOf(samplesCore.signalKind.id)).toEqual([]);
  });
});

describe('what a kind says of its one file', () => {
  const broken = { Loop: 'run\nwrong turn', walk: 'wrong foot\nodd step' };
  const faults = ['assets/programs/Loop.program:2 — wrong turn', 'assets/programs/walk.program:1 — wrong foot'];

  it('refuses an export and a launch in its own words, every fault told', async () => {
    const { exported, launched } = await projectWith(broken);

    for (const refused of [exported, launched]) {
      const cause: unknown = await refused().catch((thrown: unknown) => thrown);
      expect(cause).toBeInstanceOf(BundleRefused);
      expect(cause).toMatchObject({ message: ['Programs did not compile:', ...faults].join('\n'), faults });
    }
  });

  it('is in the report of the export it did not stop', async () => {
    const { exported } = await projectWith({ Loop: 'run', walk: 'run\nodd step' });

    expect((await exported()).warnings).toEqual(['assets/programs/walk.program:2 — odd step']);
  });
});
