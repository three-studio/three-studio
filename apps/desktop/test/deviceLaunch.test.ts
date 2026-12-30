import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ASSETS_DIR, assertDefined, fixedId } from '@three-studio/core';
import { createProject, type GameContents, type GameSource, type Project } from '@three-studio/project';
import { describe, expect, it, vi } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { ChordImporter } from '../../../packages/project/test/chords';
import { sidecarText } from '../../../packages/project/test/registries';
import { createLaunch } from '../src/main/devices/launch';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samplesCore.activate(registries);
samplesProject.activate(registries);
registries.importers.register(new ChordImporter());

/*
 * A launch: the parts of a game under the names a device asks for them by, and
 * nothing under any other. What the parts are is the project package's to test.
 */

const ENTRY = fixedId('scene', 'levels/One');
const CHORD = fixedId('asset', 'chords/major');
const SOURCE: GameSource = { entry: { id: ENTRY, name: 'Level', sceneJson: '{"unsaved":true}' }, libraries: {}, settings: {} };

/** A project holding a chord, the two files it names, one it does not, and a program. */
async function races(): Promise<Project> {
  const parent = await mkdtemp(join(tmpdir(), 'studio-launch-'));
  const project = await createProject({ registries, playerRoots: [], onAssetsChanged: () => undefined }, 'Races', parent);
  for (const [path, text] of Object.entries({
    'signals/Major.chord': 'C.signal\nnotes/E flat.signal',
    'signals/Major.chord.meta.json': sidecarText(CHORD, 'sample.signal', {}, registries),
    'signals/C.signal': 'a C',
    'signals/notes/E flat.signal': 'an E flat',
    'signals/Secret.txt': 'not named',
    'programs/Spin.program': 'spin',
  })) {
    const file = join(project.path, ASSETS_DIR, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
  }
  return project;
}

describe('a launch', () => {
  it('names each part of the game by its id, an asset with its source’s file name', async () => {
    const project = await races();

    const { manifest } = await createLaunch(project, SOURCE);

    const [first, second] = manifest.scenes;
    expect(first).toEqual({ id: ENTRY, name: 'Level', path: 'scenes/levels/One.json' });
    expect(second?.path).toBe(`scenes/${second?.id}.json`);
    expect(manifest.assets[CHORD]).toBe('assets/chords/major/Major.chord');
    expect(manifest.bundles).toEqual({ 'sample.program': 'programs.json' });
  });

  it('answers each path of its manifest: a text it holds, or a file of the project', async () => {
    const project = await races();
    const launch = await createLaunch(project, SOURCE);
    const [, other] = launch.manifest.scenes;

    expect(await launch.find('scenes/levels/One.json')).toEqual({ text: SOURCE.entry.sceneJson });
    expect(await launch.find(assertDefined(other, 'the scene on disk').path)).toEqual({
      file: join(project.path, (await project.load(null)).scenePath),
    });
    expect(await launch.find('assets/chords/major/Major.chord')).toEqual({ file: join(project.path, 'assets/signals/Major.chord') });
    expect(await launch.find('programs.json')).toEqual({ text: expect.stringContaining('spin') });
  });

  it('names an asset after its source even when its copy is what it serves', async () => {
    const project = await races();
    const copied = (game: GameContents): GameContents => ({ ...game, assets: game.assets.map((part) => ({ ...part, file: '/copies/scaled.bin' })) });

    const launch = await createLaunch({ path: project.path, gameContents: async (given) => copied(await project.gameContents(given)) }, SOURCE);

    expect(await launch.find('assets/chords/major/Major.chord')).toEqual({ file: '/copies/scaled.bin' });
    expect(await launch.find('assets/chords/major/scaled.bin')).toBeNull();
  });

  it('answers what an asset names beside it, read once something in its folder is asked for', async () => {
    const project = await races();
    const companions = vi.spyOn(ChordImporter.prototype, 'companions');
    const launch = await createLaunch(project, SOURCE);
    // A scan may have read them; the launch has not.
    companions.mockClear();
    await launch.find('assets/chords/major/Major.chord');
    expect(companions).not.toHaveBeenCalled();

    expect(await launch.find('assets/chords/major/C.signal')).toEqual({ file: join(project.path, 'assets/signals/C.signal') });
    expect(await launch.find('assets/chords/major/notes/E flat.signal')).toEqual({ file: join(project.path, 'assets/signals/notes/E flat.signal') });
    expect(companions).toHaveBeenCalledTimes(1);
    companions.mockRestore();
  });

  it('answers nothing it did not name, and leads nowhere out', async () => {
    const launch = await createLaunch(await races(), SOURCE);

    for (const path of [
      '',
      'scenes/.json',
      'scenes/nobody.json',
      'assets/chords/major',
      'assets/chords/major/Secret.txt',
      'assets/chords/major/../major/C.signal',
      'assets/chords/major/../../signals/C.signal',
      'assets/nobody/Major.chord',
      'project.json',
      '__proto__',
    ]) {
      expect(await launch.find(path), path).toBeNull();
    }
  });

  it('is told apart from every other, and says what scene it shows', async () => {
    const project = await races();

    const [one, two] = await Promise.all([createLaunch(project, SOURCE), createLaunch(project, SOURCE)]);

    // Letters and digits: it is written in a page as it is.
    expect(one.id).toMatch(/^[A-Za-z0-9]+$/);
    expect(two.id).not.toBe(one.id);
    expect(one.sceneName).toBe('Level');
    expect(one.projectPath).toBe(project.path);
  });
});
