import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  BUILD_FORMAT_VERSION,
  SCENES_DIR,
  assertDefined,
  createEmptyScene,
  defaultSettings,
  fixedId,
  serializeScene,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type SceneId,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { gameContents, type GameContents, type GamePlaces, type GameSource } from '../src/game/contents';
import type { ProjectHost } from '../src/host';
import { createProject, type Project } from '../src/project';
import { ChordImporter } from './chords';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);
samplesProject.activate(registries);
registries.importers.register(new ChordImporter());
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * What a game holds, from what is on screen: the window's memory for the scene,
 * the documents and the settings, the project's files for everything else.
 * Nothing is saved, and the scene's own file is never touched — that is the
 * whole point of launching from memory. Where each part goes is whoever
 * delivers it to say, so no name of a part is checked here but the ones the
 * test gives.
 */

const ENTRY = fixedId('scene', 'entry');
const ALPHA = fixedId('scene', 'alpha');
const BETA = fixedId('scene', 'beta');

/** The scene on screen, as the window writes it, with an entity nobody has saved. */
const UNSAVED = '{"unsaved":"crate"}';

function source(overrides: Partial<GameSource> = {}): GameSource {
  return { entry: { id: ENTRY, name: 'Level', sceneJson: UNSAVED }, libraries: {}, settings: {}, ...overrides };
}

/** Places no launch and no export gives, so that a manifest can only have them from here. */
const PLACES: GamePlaces = {
  scene: ({ id }) => `s/${id}`,
  asset: ({ entry }) => `a/${entry.id}`,
  bundle: ({ kind }) => `b/${kind}`,
};

/** A new project with no scene of its own but those a test writes. */
async function project(): Promise<Project> {
  const made = await createProject(host, 'Races', await mkdtemp(join(tmpdir(), 'studio-game-')));
  await rm(join(made.path, (await made.load(null)).scenePath));
  return made;
}

/** Writes a scene's file, by its path under `scenes/`. */
async function writeSceneFile(target: Project, path: string, id: SceneId, name: string): Promise<void> {
  const file = join(target.path, SCENES_DIR, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, serializeScene(registries, { ...createEmptyScene(), id, name }), 'utf8');
}

async function writeAssetFile(target: Project, path: string, text: string): Promise<void> {
  const file = join(target.path, ASSETS_DIR, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text, 'utf8');
}

/** An asset as a scan lists it, with a copy when one is given. */
function asset(id: AssetId, kind: AssetKind, path: string, importedPath: string | null = null): AssetEntry {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return {
    id,
    name: file.slice(0, file.lastIndexOf('.')),
    kind,
    path,
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, kind, path),
    importedPath,
  };
}

const idsOf = ({ scenes }: GameContents) => scenes.map(({ id }) => id);

describe('the scenes a game holds', () => {
  async function withScenes(): Promise<Project> {
    const target = await project();
    await writeSceneFile(target, 'alpha.scene.json', ALPHA, 'Alpha');
    await writeSceneFile(target, 'level.scene.json', ENTRY, 'Level');
    await writeSceneFile(target, 'sub/beta.scene.json', BETA, 'Beta');
    // A copy made in the Finder: it carries alpha's id, and alpha's file
    // answers to it.
    await writeSceneFile(target, 'sub/z-alpha.scene.json', ALPHA, 'Alpha copy');
    return target;
  }

  it('start with the one on screen as the window sent it, though a file on disk claims its id', async () => {
    const game = await (await withScenes()).gameContents(source());

    expect(game.scenes[0]).toEqual({ id: ENTRY, name: 'Level', content: { text: UNSAVED } });
  });

  it('are then every other by its file, the entry’s own not twice and a shadowed one not at all', async () => {
    const target = await withScenes();

    const game = await target.gameContents(source());

    expect(game.scenes.slice(1).map(({ id, content }) => [id, content])).toEqual([
      [ALPHA, { file: join(target.path, SCENES_DIR, 'alpha.scene.json') }],
      [BETA, { file: join(target.path, SCENES_DIR, 'sub', 'beta.scene.json') }],
    ]);
  });

  it('start with the entry even when no file claims its id', async () => {
    // A file removed in the Finder under an open window: the entry is held in
    // memory, so it needs none.
    const target = await withScenes();
    await rm(join(target.path, SCENES_DIR, 'level.scene.json'));

    expect(idsOf(await target.gameContents(source()))).toEqual([ENTRY, ALPHA, BETA]);
  });

  it('start with the entry when a scene in another folder shares its name', async () => {
    // First, so the player — which gives a shared name to the first scene that
    // has it — answers `scenes.current` with the entry, as Play does.
    const target = await withScenes();
    await writeSceneFile(target, 'another/level.scene.json', fixedId('scene', 'other'), 'Level');

    const game = await target.gameContents(source());

    expect(game.scenes.find(({ name }) => name === 'Level')?.id).toBe(ENTRY);
    expect(idsOf(game)).toContain('other');
  });

  it('are read, and never written', async () => {
    const target = await withScenes();
    const file = join(target.path, SCENES_DIR, 'level.scene.json');
    const before = await readFile(file);

    await target.gameContents(source());

    expect((await readFile(file)).equals(before)).toBe(true);
  });
});

describe('the assets a game holds', () => {
  const BRICK = 'assets/textures/brick.png';
  const COPY = '.studio/imported/brick/copy.png';

  it('are every one that ships as a file: none that ships in its kind’s one file, no document', async () => {
    const target = await project();
    await writeAssetFile(target, 'textures/brick.png', 'x');
    await writeAssetFile(target, 'signals/harbour/horn.signal', 'x');
    await writeAssetFile(target, 'programs/Spin.program', 'spin');
    await writeAssetFile(target, 'tunings/Slow.tuning.json', '{}');

    const game = await target.gameContents(source());

    const scanned = (await target.listAssets()).manifest.assets;
    expect(game.assets.map(({ entry }) => entry.path).sort()).toEqual(['assets/signals/harbour/horn.signal', BRICK]);
    // The entries of the project's list, which say what the game reads of each.
    for (const { entry } of game.assets) expect(scanned).toContain(entry);
  });

  it('are files of a kind of documents too, when the file is no document', async () => {
    const target = await project();
    // A tuning written in code: a file as any other.
    const wild = asset(fixedId('asset', 'wild'), 'sample.tuning', 'assets/tunings/Wild.js');
    const slow = asset(fixedId('asset', 'slow'), 'sample.tuning', 'assets/tunings/Slow.tuning.json');

    const game = await gameContents(registries, target.path, [wild, slow], source());

    expect(game.assets.map(({ entry }) => entry.id)).toEqual(['wild']);
  });

  it('ship by their smaller copy when they have one, by their source otherwise', async () => {
    const target = await project();
    const scaled = asset(fixedId('asset', 'scaled'), 'texture', BRICK, COPY);
    const plain = asset(fixedId('asset', 'plain'), 'texture', BRICK);

    const game = await gameContents(registries, target.path, [scaled, plain], source());

    expect(game.assets.map(({ file }) => file)).toEqual([join(target.path, COPY), join(target.path, BRICK)]);
  });
});

describe('what an asset names beside it', () => {
  const CHORD = 'assets/signals/Major.chord';

  /** The one asset of a game: a chord naming these files, and the count of times it was read. */
  async function chord(text: string | null) {
    const target = await project();
    const read = { times: 0 };
    class CountedChords extends ChordImporter {
      override companions(...args: Parameters<ChordImporter['companions']>) {
        read.times += 1;
        return super.companions(...args);
      }
    }
    const own = builtInRegistries();
    samples.activate(own);
    samplesProject.activate(own);
    own.importers.register(new CountedChords());
    if (text !== null) await writeAssetFile(target, 'signals/Major.chord', text);
    const entry = asset(fixedId('asset', 'major'), 'sample.signal', CHORD, '.studio/imported/major/copy.chord');
    const game = await gameContents(own, target.path, [entry], source());
    return { target, read, part: assertDefined(game.assets[0], 'the chord') };
  }

  it('is found beside its source, whatever file ships', async () => {
    const { target, part } = await chord('C.signal\nnotes/E.signal');

    expect(await part.sideFiles()).toEqual([
      { name: 'C.signal', file: join(target.path, ASSETS_DIR, 'signals', 'C.signal') },
      { name: 'notes/E.signal', file: join(target.path, ASSETS_DIR, 'signals', 'notes', 'E.signal') },
    ]);
  });

  it('is read when first asked for, and once', async () => {
    const { read, part } = await chord('C.signal');
    expect(read.times).toBe(0);

    const [first, second] = await Promise.all([part.sideFiles(), part.sideFiles()]);

    expect(second).toBe(first);
    expect(await part.sideFiles()).toBe(first);
    expect(read.times).toBe(1);
  });

  it('is no file out of its folder, and nothing for one that is not there to read', async () => {
    expect((await (await chord('../textures/brick.png\nC.signal')).part.sideFiles()).map(({ name }) => name)).toEqual(['C.signal']);
    expect(await (await chord(null)).part.sideFiles()).toEqual([]);
  });
});

describe('the one file of a kind', () => {
  it('is a part of the game, and none for a project without one of its assets', async () => {
    const withProgram = await project();
    await writeAssetFile(withProgram, 'programs/Spin.program', 'spin');

    const { bundles } = await withProgram.gameContents(source());

    expect(bundles.map(({ kind, fileName }) => [kind, fileName])).toEqual([['sample.program', 'programs.json']]);
    expect(bundles[0]?.text).toContain('spin');
    expect((await (await project()).gameContents(source())).bundles).toEqual([]);
  });
});

describe('the manifest of a game', () => {
  it('has each part where whoever delivers it puts it', async () => {
    const target = await project();
    await writeSceneFile(target, 'alpha.scene.json', ALPHA, 'Alpha');
    await writeAssetFile(target, 'signals/horn.signal', 'x');
    await writeAssetFile(target, 'programs/Spin.program', 'spin');

    const game = await target.gameContents(source());
    const build = game.manifest(PLACES);

    const horn = assertDefined(game.assets[0], 'the horn').entry;
    expect(build.scenes).toEqual([
      { id: ENTRY, name: 'Level', path: 's/entry' },
      // Named by its file, as the project lists it.
      { id: ALPHA, name: 'alpha', path: 's/alpha' },
    ]);
    expect(build.assets).toEqual({ [horn.id]: `a/${horn.id}` });
    expect(build.assetSettings).toEqual({ [horn.id]: horn.settings });
    expect(build.bundles).toEqual({ 'sample.program': 'b/sample.program' });
  });

  it('carries the settings and every document as the window sent them, a module’s kind with the kernel’s', async () => {
    const given = source({
      // Already proven by their kinds, and only carried from here.
      libraries: {
        prefab: { crate: { version: 3, name: 'Crate' } },
        'sample.tuning': { slow: { version: 1, values: { gain: 0.5 } } },
        'probe.note': { n1: { level: 2 } },
      },
      settings: { 'rendering.exposure': 1.5, 'weather.wind': [0, -3, 0], 'scenes.loading': fixedId('scene', 'loading') },
    });

    const build = (await (await project()).gameContents(given)).manifest(PLACES);

    expect(build.settings).toBe(given.settings);
    expect(build.libraries).toEqual(given.libraries);
    // The JSON that was read, with no document written again.
    expect(build.libraries['prefab']?.['crate']).toBe(given.libraries['prefab']?.['crate']);
  });

  it('is titled with the project’s name, on every module the player has, at the current format', async () => {
    const build = (await (await project()).gameContents(source())).manifest(PLACES);

    expect(build.title).toBe('Races');
    // As Play runs on every one the editor has.
    expect(build.modules).toBeNull();
    expect(build.formatVersion).toBe(BUILD_FORMAT_VERSION);
    expect(build.formatVersion).toBe(8);
  });
});
