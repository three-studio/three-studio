import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  ASSETS_DIR,
  BUILD_FORMAT_VERSION,
  BUILD_LAYOUT,
  PROJECT_FILE_NAME,
  PROJECT_FORMAT_VERSION,
  SCENES_DIR,
  assertDefined,
  buildActiveProfile,
  buildProfiles,
  createEntity,
  createMaterial,
  createMeshEntity,
  componentsOfType,
  meshType,
  modelType,
  createPrefabDoc,
  createPrefabInstance,
  createStarterScene,
  decodeScene,
  fixedId,
  insertEntity,
  putComponent,
  serializeScene,
  decodeBuildManifest,
  decodeJson,
  decodeLibraries,
  decodeProjectFile,
  documentsOf,
  type BuildManifest,
  type BuildProfile,
  type ComponentDoc,
  type ProjectFile,
  type SettingsJson,
  type SceneId,
  scenesLoading,
  scenesPersistent,
  type Setting,
  unwrap,
  withSetting,
  type AssetKind,
  prefabFromEntities,
  prefabKind,
  writeDocument,
  type PrefabDoc,
  type AssetId,
} from '@three-studio/core';
import type { ExportResult } from '@three-studio/host-api';
import { describe, expect, it } from 'vitest';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { createDocument } from '../src/assets/assetLibraries';
import { scanAssets } from './scan';
import { BUILD_FILES_NAME, parseBuildFileList, verifyBuild, type BuildFileList } from '../src/build/buildFiles';
import { exportBuild } from '../src/build/exportBuild';
import type { PlayerModule } from '../src/build/playerModules';
import { openProject } from '../src/project';
import { builtInRegistries, sidecarText } from './registries';

const registries = builtInRegistries();
samplesCore.activate(registries);
samplesProject.activate(registries);

/*
 * The export is the one place the editor writes something a stranger runs, so
 * what ends up in the folder is worth pinning: the wrong asset missing is a
 * build that loads and shows nothing.
 */

const TEX_USED = fixedId('asset', 'tex-used');
const TEX_SKY = fixedId('asset', 'tex-sky');
const SIGNAL_BEEP = fixedId('asset', 'signal-beep');

async function writeAsset(
  root: string,
  path: string,
  id: string,
  kind: AssetKind,
  settings: Record<string, unknown> = {},
): Promise<void> {
  const file = join(root, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, 'x', 'utf8');
  await writeFile(
    `${file}.meta.json`,
    sidecarText(id, kind, settings, registries),
    'utf8',
  );
}

/**
 * A project with a texture used by a material, an HDR used by the environment,
 * one unused texture, and a template to copy.
 *
 * The HDR earns its place in the shared fixture rather than a test of its own:
 * it is named by `scene.environment` and by nothing else, and the collector
 * used to walk only the component tables. So it shipped in no build, and a
 * scene that was right in the editor came up with no sky and every surface
 * unlit — with no warning, because the exporter only reports the opposite case.
 */
/** A prefab written into the project as a window's would be, under its own id. */
async function createPrefab(projectPath: string, prefab: PrefabDoc): Promise<AssetId> {
  await createDocument(registries, projectPath, prefabKind.id, prefab.name, writeDocument(registries, prefabKind, prefab), prefab.id);
  return prefab.id;
}

async function makeProject(settings: SettingsJson = {}): Promise<{ projectPath: string; templateRoot: string }> {
  const root = await mkdtemp(join(tmpdir(), 'studio-export-'));
  const projectPath = join(root, 'project');
  await mkdir(join(projectPath, SCENES_DIR), { recursive: true });

  await writeAsset(projectPath, `${ASSETS_DIR}/textures/used.png`, TEX_USED, 'texture');
  await writeAsset(projectPath, `${ASSETS_DIR}/textures/spare.png`, 'tex-spare', 'texture');
  await writeAsset(projectPath, `${ASSETS_DIR}/textures/sky.hdr`, TEX_SKY, 'texture');
  // An asset of a kind the kernel does not define, with what its file says.
  // Nothing about it is special in the copy loop, and this is what proves it:
  // the exporter names no kind, and a module's ships as its own do.
  await writeAsset(projectPath, `${ASSETS_DIR}/signals/beep.signal`, SIGNAL_BEEP, 'sample.signal', { level: 0.5, lines: 12 });

  const scene = createStarterScene(registries);
  const cube = createEntity('Cube', [{ ...meshType.create(), material: { ...createMaterial(), colorMap: TEX_USED } }]);
  insertEntity(scene, cube);
  // One image in both slots, which is the usual way a scene is lit.
  scene.environment.backgroundMode = 'texture';
  scene.environment.backgroundTexture = TEX_SKY;
  scene.environment.environmentTexture = TEX_SKY;
  insertEntity(scene, createEntity('Beep', [{ ...samplesCore.beaconType.create(), signalId: SIGNAL_BEEP }]));
  await writeFile(join(projectPath, SCENES_DIR, 'main.scene.json'), serializeScene(registries, scene), 'utf8');

  const project: ProjectFile = {
    version: PROJECT_FORMAT_VERSION,
    name: 'Export Test',
    engineVersion: '0.1.0',
    startScene: scene.id,
    settings,
  };
  await writeFile(join(projectPath, PROJECT_FILE_NAME), JSON.stringify(project), 'utf8');

  // Stands in for `apps/player/dist`, which the exporter copies wholesale.
  const templateRoot = join(root, 'roots');
  const template = join(templateRoot, 'player');
  await mkdir(join(template, 'player'), { recursive: true });
  // Shaped like what Vite emits, not a bare doctype: the base URL is written
  // into `<head>`, and a fixture with no head would pass a test the real
  // template fails.
  await writeFile(join(template, 'index.html'), TEMPLATE_HTML, 'utf8');
  await writeFile(join(template, 'modules.json'), JSON.stringify(PLAYER), 'utf8');
  await writeFile(join(template, 'player', 'player.js'), '// player', 'utf8');
  for (const file of new Set(PLAYER.flatMap(({ files, later }) => [...files, ...later]))) {
    await writeFile(join(template, ...file.split('/')), `// ${file}`, 'utf8');
  }

  return { projectPath, templateRoot };
}

/** Puts a component on the main scene's first entity. */
async function addToMainScene(projectPath: string, component: ComponentDoc): Promise<void> {
  const file = join(projectPath, SCENES_DIR, 'main.scene.json');
  const scene = unwrap(decodeScene(registries, await readFile(file, 'utf8')), 'Scene file');
  putComponent(scene, assertDefined([...scene.entities.keys()][0], 'the first entity'), component);
  await writeFile(file, serializeScene(registries, scene), 'utf8');
}

async function setProjectSetting<T>(projectPath: string, setting: Setting<T>, value: T): Promise<void> {
  const file = join(projectPath, PROJECT_FILE_NAME);
  const project = unwrap(decodeProjectFile(JSON.parse(await readFile(file, 'utf8'))), PROJECT_FILE_NAME);
  await writeFile(file, JSON.stringify({ ...project, settings: withSetting(project.settings, setting, value) }), 'utf8');
}

/** A scene written beside the main one, under `name`, its id handed back. */
async function writeScene(projectPath: string, name: string, model?: AssetId): Promise<SceneId> {
  const scene = createStarterScene(registries);
  scene.name = name;
  if (model !== undefined) {
    putComponent(scene, assertDefined([...scene.entities.keys()][0], 'the first entity'), { ...modelType.create(), assetId: model });
  }
  await writeFile(join(projectPath, SCENES_DIR, `${name}.scene.json`), serializeScene(registries, scene), 'utf8');
  return scene.id;
}

async function mainSceneId(projectPath: string): Promise<SceneId> {
  return unwrap(decodeScene(registries, await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8')), 'main').id;
}

const DOOR = fixedId('asset', 'program-door');

/** Writes a program of the project, which the main scene runs with these values: `null` for one it does not name. */
async function addProgram(
  projectPath: string,
  programId: AssetId,
  text: string,
  values: samplesCore.RunnerComponent['values'] | null = {},
): Promise<void> {
  const path = `${ASSETS_DIR}/programs/${programId}.program`;
  await writeAsset(projectPath, path, programId, 'sample.program');
  await writeFile(join(projectPath, ...path.split('/')), text, 'utf8');
  if (values !== null) await addToMainScene(projectPath, { ...samplesCore.runnerType.create(), programId, values });
}

/** The modules of the player the export finds, as its build writes them: what `makeProject` holds asks for none. */
const PLAYER: readonly PlayerModule[] = [
  { id: 'trails', needs: [], files: ['player/trails.js', 'player/shared.js'], later: ['player/touch.js'], types: [], kinds: [], members: [] },
  { id: 'sparks', needs: ['trails'], files: ['player/sparks.js', 'player/shared.js'], later: [], types: ['sample.relay'], kinds: [], members: [] },
  { id: 'flares', needs: [], files: ['player/flares.js', 'player/shared.js'], later: [], types: ['sample.runner'], kinds: ['sample.program'], members: [] },
];

const TEMPLATE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Studio Build</title>
    <link rel="icon" href="./favicon.svg" />
    <script type="module" crossorigin src="./player/player.js"></script>
  </head>
  <body><canvas id="view"></canvas></body>
</html>
`;

/** The page an export writes with no base: the template, titled after the game. */
const PAGE = TEMPLATE_HTML.replace('<title>Studio Build</title>', '<title>Export Test</title>');

/** An export of one profile into one folder, as an open project runs it. */
const exportInto = (
  projectPath: string,
  chosen: BuildProfile,
  outputDir: string,
  playerRoots: readonly string[],
): Promise<ExportResult> => 
  exportBuild(
    { registries, playerRoots },
    projectPath,
    chosen,
    outputDir,
    { exporting: new Set(), assets: () => scanAssets(registries, projectPath) },
    () => undefined,
  );

/** The manifest an export wrote, read as its player reads it. */
const manifestOf = (json: string): BuildManifest => unwrap(decodeBuildManifest(unwrap(decodeJson(json), 'build.json')), 'build.json');

/** The first scene of a manifest, or the one at `index`: a build that lists fewer is the failure itself. */
const sceneAt = (build: BuildManifest, index = 0): BuildManifest['scenes'][number] =>
  assertDefined(build.scenes[index], `scene ${index} of the build`);

const buildOf = async (outputDir: string): Promise<BuildManifest> =>
  manifestOf(await readFile(join(outputDir, ...BUILD_LAYOUT.manifest.split('/')), 'utf8'));

/** Where a path the manifest holds is on disk: relative to the manifest, in `game/`. */
const inGame = (outputDir: string, path: string): string =>
  join(outputDir, BUILD_LAYOUT.game, ...path.split('/'));

const listOf = async (outputDir: string): Promise<BuildFileList> =>
  parseBuildFileList(JSON.parse(await readFile(join(outputDir, BUILD_FILES_NAME), 'utf8')));

function profile(overrides: Partial<BuildProfile> = {}): BuildProfile {
  return {
    id: 'web',
    name: 'Web',
    target: 'web',
    scenes: [],
    includeAllAssets: false,
    title: 'Export Test',
    basePath: '',
    ...overrides,
  };
}

/** The project `makeProject` lays out, opened as an app opens it, with one more image dropped in it: a look would give it a sidecar. */
async function openedProject(settings: SettingsJson = {}) {
  const { projectPath, templateRoot } = await makeProject(settings);
  await writeFile(join(projectPath, ASSETS_DIR, 'textures', 'dropped.png'), 'x', 'utf8');
  const open = (playerRoots: readonly string[]) =>
    openProject({ registries, playerRoots, onAssetsChanged: () => undefined }, projectPath);
  const looked = async () => (await readdir(join(projectPath, ASSETS_DIR, 'textures'))).includes('dropped.png.meta.json');
  return { projectPath, templateRoot, open, looked, project: await open([join(templateRoot, 'nothing-here'), templateRoot]) };
}

/*
 * What a build is comes from `project.json`, whoever asks for it: Package… saves
 * its choice before it exports, and a command line names a profile by its id.
 */
describe('the profile a build is made of', () => {
  const itch = profile({ id: 'itch', name: 'Itch page' });

  it('is the active one, or the one of the id it is asked for', async () => {
    const { project } = await openedProject({ [buildProfiles.id]: [profile(), itch], [buildActiveProfile.id]: 'itch' });

    expect(await project.buildProfile(null)).toEqual(itch);
    expect(await project.buildProfile('web')).toEqual(profile());
  });

  it('is read from the file at each call', async () => {
    const { project, projectPath } = await openedProject();
    const file = join(projectPath, PROJECT_FILE_NAME);
    const before = unwrap(decodeProjectFile(JSON.parse(await readFile(file, 'utf8'))), PROJECT_FILE_NAME);
    await writeFile(file, JSON.stringify({ ...before, settings: withSetting({}, buildProfiles, [profile({ title: 'Renamed' })]) }), 'utf8');

    expect((await project.buildProfile(null)).title).toBe('Renamed');
  });

  it('is refused when the project has none of that id, with those it has', async () => {
    // Any string: the ids are the author's, and one deleted in another window
    // leaves the active profile pointing at nothing.
    const { project } = await openedProject({ [buildProfiles.id]: [profile(), itch], [buildActiveProfile.id]: 'gone' });

    const has = 'This project has web ("Web"), itch ("Itch page").';
    await expect(project.buildProfile(null)).rejects.toThrow(`No build profile "gone". ${has}`);
    await expect(project.buildProfile('Web')).rejects.toThrow(`No build profile "Web". ${has}`);
  });
});

/*
 * What whoever asks for a build gives is the profile, the folder and somewhere
 * to say how far the export is. The rest is the open project's own.
 */
describe('an export of the open project', () => {
  it('builds the profile it is given into the folder it is given, with the player its host named', async () => {
    const { projectPath, project } = await openedProject();
    const outputDir = join(projectPath, '..', 'out-itch');
    const steps: string[] = [];

    const result = await project.exportBuild(profile({ id: 'itch', title: 'On itch' }), outputDir, ({ step }) => steps.push(step));

    expect(result.outputDir).toBe(outputDir);
    expect((await verifyBuild(outputDir)).ok).toBe(true);
    expect((await buildOf(outputDir)).title).toBe('On itch');
    expect(steps.length).toBeGreaterThan(0);
  });

  it('refuses what needs no asset before it looks at them: a wrong folder costs no copy', async () => {
    const { projectPath, project, open, looked } = await openedProject();
    const outputDir = join(projectPath, '..', 'out-refused');
    const noPlayer = await open([join(projectPath, 'nothing-here')]);

    await expect(project.exportBuild(profile({ basePath: '/a b/' }), outputDir, () => undefined)).rejects.toThrow('space');
    await expect(noPlayer.exportBuild(profile(), outputDir, () => undefined)).rejects.toThrow('The web player has not been built');
    await expect(project.exportBuild(profile(), projectPath, () => undefined)).rejects.toThrow('is the project itself');
    expect(await looked()).toBe(false);

    await project.exportBuild(profile(), outputDir, () => undefined);
    expect(await looked()).toBe(true);
  });

  it('refuses a second export into a folder while the first is still writing, and takes it after', async () => {
    const { projectPath, project } = await openedProject();
    const outputDir = join(projectPath, '..', 'out-twice');
    const exported = () => project.exportBuild(profile(), outputDir, () => undefined);

    const both = await Promise.allSettled([exported(), exported()]);
    expect(both.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    const reasons = both.flatMap((one) => (one.status === 'rejected' ? [String(one.reason)] : []));
    expect(reasons.join()).toMatch(/already running/);

    await expect(exported()).resolves.toMatchObject({ outputDir });
  });
});

describe('web export', () => {
  it('writes a folder that carries the player, the scene and what it references', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // The player, copied as-is.
    expect(await readdir(outputDir)).toContain('index.html');
    expect(await readdir(join(outputDir, 'player'))).toContain('player.js');

    // Read once, and against the declaration the exporter writes to: an inline
    // shape here would be a fourth statement of the same manifest.
    const build = await buildOf(outputDir);

    /*
     * The scene, at the path the manifest gives: named after the scene, for
     * whoever opens the folder, and by its content, so a cache never mixes two
     * builds. Nothing at the root: the entry scene used to be renamed to
     * `scene.json` there while the others went under `scenes/`.
     */
    const entry = sceneAt(build);
    expect(entry.name).toBe('main');
    expect(entry.path).toMatch(/^scenes\/main\.[0-9a-f]{8}\.json$/);
    expect(await readdir(outputDir)).not.toContain('scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(inGame(outputDir, entry.path), 'utf8')), entry.path);
    expect(scene.id).toBe(entry.id);
    expect(scene.entities.size).toBeGreaterThan(0);

    /*
     * Only the referenced texture, and reachable at the path the manifest
     * gives. The name carries eight hex characters of the file's own digest —
     * see `hashedName` — so the assertion is on the shape, and then on the
     * folder holding exactly what the manifest points at.
     */
    const paths = build.assets;
    expect(paths['tex-used']).toMatch(/^assets\/textures\/used\.[0-9a-f]{8}\.png$/);
    // Named by `scene.environment` and by no component. It is also the largest
    // file a scene usually carries, so it is the one whose absence is loudest.
    expect(paths['tex-sky']).toMatch(/^assets\/textures\/sky\.[0-9a-f]{8}\.hdr$/);
    expect(paths['tex-spare']).toBeUndefined();
    expect((await readdir(join(outputDir, 'game', 'assets', 'textures'))).sort()).toEqual(
      [
        assertDefined(paths['tex-sky'], 'the sky texture'),
        assertDefined(paths['tex-used'], 'the used texture'),
      ]
        .map((path) => basename(path))
        .sort(),
    );

    expect(build.title).toBe('Export Test');
    // Named, not probed for: a static server that answers unknown paths with
    // its index page returns 200 and HTML, so asking it whether the bundle
    // exists cannot be answered. This project has no such file.
    expect(build.bundles).toEqual({});
    expect((await readdir(join(outputDir, 'game'))).sort()).toEqual(['assets', 'build.json', 'scenes']);

    // The signal travels like anything else: `collectSceneAssets` reaches it
    // through `componentAssets`, which follows the asset fields of any schema.
    expect(paths['signal-beep']).toMatch(/^assets\/signals\/beep\.[0-9a-f]{8}\.signal$/);

    // Three, not four: the spare texture is not referenced. And three rather
    // than one is the whole point — the sky counts, and so does the signal.
    expect(result).toMatchObject({ sceneCount: 1, assetCount: 3, warnings: [] });
  });

  it('carries the asset table and the documents in the manifest itself, and no file of a document', async () => {
    /*
     * Six requests before the first frame, three of them for documents that are
     * small and always needed. Since format 4 they are in `build.json`, and the
     * three files are not written any more — which is the half of the change a
     * reader of the player cannot check. Nor is a shared material's own file,
     * which shipped beside the manifest and nothing ever read.
     */
    const { projectPath, templateRoot } = await makeProject();

    // A shared material, so the field carries something rather than an empty
    // object: what has to survive the move is the content, not the key.
    await mkdir(join(projectPath, ASSETS_DIR, 'materials'), { recursive: true });
    const materialFile = join(projectPath, ASSETS_DIR, 'materials', 'Shared.material.json');
    await writeFile(
      materialFile,
      JSON.stringify({ version: 1, material: { ...createMaterial(), color: '#00ff00' } }),
      'utf8',
    );
    await writeFile(
      `${materialFile}.meta.json`,
      sidecarText('mat-shared', 'material'),
      'utf8',
    );
    const scenePath = join(projectPath, SCENES_DIR, 'main.scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(scenePath, 'utf8')), 'Scene file');
    for (const held of componentsOfType(scene, 'mesh').values()) {
      for (const mesh of held.values()) {
        if (mesh.type === 'mesh') mesh.materialId = fixedId('asset', 'mat-shared');
      }
    }
    await writeFile(scenePath, serializeScene(registries, scene), 'utf8');

    const outputDir = join(projectPath, '..', 'out-manifest');
    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    expect(build.formatVersion).toBe(BUILD_FORMAT_VERSION);
    expect(build.assets['tex-used']).toMatch(/^assets\/textures\/used\./);
    // The JSON of its file, its version with it; and no kind that ships none.
    expect(Object.keys(build.libraries)).toEqual(['material']);
    expect(build.libraries['material']).toEqual({
      'mat-shared': { version: 1, material: { ...createMaterial(), color: '#00ff00' } },
    });
    expect(build.assets).not.toHaveProperty('mat-shared');
    expect(build.assetSettings).not.toHaveProperty('mat-shared');
    expect(await readdir(join(outputDir, 'game', 'assets'))).not.toContain('materials');
    // It is one of the assets that ship all the same: the texture, the sky, the clip, and it.
    expect(result.assetCount).toBe(4);

    const files = await readdir(outputDir);
    for (const gone of ['assets.json', 'materials.json', 'prefabs.json']) {
      expect(files).not.toContain(gone);
    }
  });

  it('writes the manifest in the order its fields are declared, a prefab among them', async () => {
    /*
     * A document holds Maps, and the manifest is written by the encoder for
     * messages, which keeps the order things were built in. The writer for files
     * sorts every key, and would put `assetSettings` first and rewrite every
     * export's bytes: nothing about the format moved, so no export's does.
     */
    const { projectPath, templateRoot } = await makeProject();
    const crate = createMeshEntity('box');
    const prefab = createPrefabDoc('Crate', [crate.entity], crate.entity.id);
    const prefabId = await createPrefab(projectPath, prefab);
    // Only what a shipped scene places is shipped.
    const scenePath = join(projectPath, SCENES_DIR, 'main.scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(scenePath, 'utf8')), 'Scene file');
    insertEntity(scene, createEntity('Crate', [createPrefabInstance(prefabId)]));
    await writeFile(scenePath, serializeScene(registries, scene), 'utf8');

    const outputDir = join(projectPath, '..', 'out-order');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const text = await readFile(join(outputDir, ...BUILD_LAYOUT.manifest.split('/')), 'utf8');
    const build = manifestOf(text);
    expect(text.startsWith('{\n  "formatVersion": ')).toBe(true);
    expect(Object.keys(build)).not.toEqual(Object.keys(build).sort());
    expect(build.libraries).toMatchObject({ prefab: { [prefabId]: { name: 'Crate', root: crate.entity.id } } });
    // As the player reads it: the JSON of each prefab becomes a document.
    expect(documentsOf(unwrap(decodeLibraries(registries, build.libraries), 'build.json'), prefabKind).get(prefabId)?.entities).toBeInstanceOf(Map);
  });

  it('says when a shipped scene names a document this build refuses, which is not in it: a prefab, a material', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const crate = createMeshEntity('box');
    const prefabId = await createPrefab(projectPath, createPrefabDoc('Crate', [crate.entity], crate.entity.id));
    const prefabPath = join(projectPath, ASSETS_DIR, 'prefabs', 'Crate.prefab.json');
    // Written by a build of another format, which nothing converts.
    await writeFile(prefabPath, JSON.stringify({ ...JSON.parse(await readFile(prefabPath, 'utf8')), version: 1 }), 'utf8');
    // A material written by hand, which used to be left out with nothing said; and one no scene names.
    for (const id of ['mat-old', 'mat-unused']) {
      const material = join(projectPath, ASSETS_DIR, 'materials', `${id}.material.json`);
      await mkdir(join(material, '..'), { recursive: true });
      await writeFile(material, JSON.stringify({ version: 1, material: { color: '#ff0000' } }), 'utf8');
      await writeFile(`${material}.meta.json`, sidecarText(id, 'material'), 'utf8');
    }
    const scenePath = join(projectPath, SCENES_DIR, 'main.scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(scenePath, 'utf8')), 'Scene file');
    insertEntity(scene, createEntity('Crate', [createPrefabInstance(prefabId)]));
    insertEntity(scene, createEntity('Ball', [{ ...meshType.create(), materialId: fixedId('asset', 'mat-old') }]));
    await writeFile(scenePath, serializeScene(registries, scene), 'utf8');
    const outputDir = join(projectPath, '..', 'out-refused');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const said = result.warnings.join('\n');
    expect(said).toMatch(
      /Prefab assets\/prefabs\/Crate\.prefab\.json could not be read and is not in this build:\nversion: written in format 1/,
    );
    expect(said).toMatch(/Material assets\/materials\/mat-old\.material\.json could not be read and is not in this build:\nmaterial\./);
    expect(said).not.toContain('mat-unused');
    expect((await buildOf(outputDir)).libraries).toEqual({});
  });

  it('says when a document a shipped scene names is gone by the time it is read', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const crate = createMeshEntity('box');
    const prefabId = await createPrefab(projectPath, createPrefabDoc('Crate', [crate.entity], crate.entity.id));
    const scenePath = join(projectPath, SCENES_DIR, 'main.scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(scenePath, 'utf8')), 'Scene file');
    insertEntity(scene, createEntity('Crate', [createPrefabInstance(prefabId)]));
    await writeFile(scenePath, serializeScene(registries, scene), 'utf8');

    // Deleted in the Finder while the export runs, right after its look at the assets.
    const assets = async () => {
      const seen = await scanAssets(registries, projectPath);
      await rm(join(projectPath, ASSETS_DIR, 'prefabs', 'Crate.prefab.json'));
      return seen;
    };
    const result = await exportBuild(
      { registries, playerRoots: [templateRoot] },
      projectPath,
      profile(),
      join(projectPath, '..', 'out-gone'),
      { exporting: new Set(), assets },
      () => undefined,
    );

    expect(result.warnings).toEqual(['Prefab assets/prefabs/Crate.prefab.json could not be read and is not in this build.']);
  });

  it('carries a document of a module’s kind a shipped scene links to, no other, and the file that document names', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const [TUNING, SPARE, DRONE] = [fixedId('asset', 'tuning'), fixedId('asset', 'spare-tuning'), fixedId('asset', 'signal-drone')];
    await writeAsset(projectPath, `${ASSETS_DIR}/signals/drone.signal`, DRONE, 'sample.signal', { level: 1, lines: 1 });
    for (const [name, id] of [['Slow', TUNING], ['Spare', SPARE]] as const) {
      const text = writeDocument(registries, samplesCore.tuningKind, samplesCore.tuningOf(DRONE));
      await createDocument(registries, projectPath, samplesCore.tuningKind.id, name, text, id);
    }
    const scenePath = join(projectPath, SCENES_DIR, 'main.scene.json');
    const scene = unwrap(decodeScene(registries, await readFile(scenePath, 'utf8')), 'Scene file');
    insertEntity(scene, createEntity('Relay', [{ ...samplesCore.relayType.create(), tuningId: TUNING }]));
    await writeFile(scenePath, serializeScene(registries, scene), 'utf8');
    const outputDir = join(projectPath, '..', 'out-tuning');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(result.warnings).toEqual([]);
    const build = await buildOf(outputDir);
    expect(Object.keys(build.libraries['sample.tuning'] ?? {})).toEqual([TUNING]);
    const read = unwrap(decodeLibraries(registries, build.libraries), 'build.json');
    expect(documentsOf(read, samplesCore.tuningKind).get(TUNING)).toEqual(samplesCore.tuningOf(DRONE));
    expect(await readdir(join(outputDir, 'game', 'assets'))).not.toContain('tunings');
    expect(build.assets[DRONE]).toMatch(/drone/);
  });

  it('renames an asset whose bytes changed, so a re-export is not served stale', async () => {
    /*
     * The bug this closes was silent and only ever hit people who had already
     * visited the page: the player bundle was hashed by Vite from the start,
     * the project's own files were not, so a re-exported texture kept its URL
     * and the browser went on serving the one it had.
     *
     * The file is rewritten *outside* the editor, which is the case that decides
     * where the digest comes from. `AssetMeta.hash` is taken at import and
     * refreshed only when the editor itself rewrites a material or a prefab, so
     * a texture edited in another program keeps it for ever — reusing it here
     * would have reproduced the very bug, for the commonest way of hitting it.
     */
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-rehash');
    const texture = join(projectPath, ASSETS_DIR, 'textures', 'used.png');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const before = await buildOf(outputDir);

    await writeFile(texture, 'something else entirely', 'utf8');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const after = await buildOf(outputDir);

    expect(after.assets?.['tex-used']).not.toBe(before.assets?.['tex-used']);
    // The one that did not change keeps its name, or the hash would be naming
    // the export rather than the file.
    expect(after.assets?.['tex-sky']).toBe(before.assets?.['tex-sky']);

    // And the folder holds one of it, not two. A hashed copy lands beside its
    // predecessor rather than over it, so without taking the old one back a
    // folder re-exported through a morning of tweaking carries every round.
    const shipped = await readdir(join(outputDir, 'game', 'assets', 'textures'));
    const usedAfter = assertDefined(after.assets?.['tex-used'], 'the used texture after the edit');
    const usedBefore = assertDefined(before.assets?.['tex-used'], 'the used texture before the edit');
    expect(shipped).toContain(basename(usedAfter));
    expect(shipped).not.toContain(basename(usedBefore));
  });

  it('ships what an asset was imported with, so the build sounds and looks like the editor', async () => {
    // A clip's gain is read as it is decoded, an image's wrapping as it is
    // drawn. A build that shipped without its assets' settings would play every
    // sound at the wrong level.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    expect(build.assetSettings['signal-beep']).toEqual({ kind: 'sample.signal', level: 0.5, lines: 12 });
  });

  it('carries the project\'s settings as overrides by id, so the build draws and steps as the editor did', async () => {
    /*
     * Only `forceWebGL` used to travel, then whole sections. Dropped, the loss
     * was silent because `createRenderer`'s defaults agreed with the factory's:
     * a project asking for 4096 shadow maps got 4096 in the viewport and 2048
     * in the build, and a project stepped at 120 played so in the editor and
     * lost it in the thing people download. A setting this build does not
     * register rides along, for a player that does.
     */
    const settings = {
      'rendering.shadowMapSize': '4096',
      'rendering.antialias': false,
      'physics.fixedRate': '120',
      'weather.wind': { speed: 3 },
      'weather.fronts': [{ id: 'cold', name: 'Cold', ignores: ['warm'] }],
    };
    const { projectPath, templateRoot } = await makeProject(settings);
    const outputDir = join(projectPath, '..', 'out-settings');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    expect(build.settings).toEqual(settings);
    expect(Object.keys(build)).not.toContain('rendering');
    expect(build.formatVersion).toBe(8);
  });

  it('refuses a project whose setting its registered setting refuses, naming it', async () => {
    const { projectPath, templateRoot } = await makeProject({ 'rendering.exposure': 'bright' });

    await expect(exportInto(projectPath, profile(), join(projectPath, '..', 'out-refused'), [templateRoot])).rejects.toThrow(
      'settings.rendering.exposure: expected a finite number, found "bright"',
    );
  });

  it('titles the page and the manifest after the project when the profile has no title', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-untitled');

    await exportInto(projectPath, profile({ title: '' }), outputDir, [templateRoot]);

    expect((await buildOf(outputDir)).title).toBe('Export Test');
    expect(await readFile(join(outputDir, BUILD_LAYOUT.page), 'utf8')).toContain('<title>Export Test</title>');
  });

  it('tells the player which images its file names do not describe', async () => {
    const { projectPath, templateRoot } = await makeProject();
    // An Ultra HDR image is a `.jpg`. Without a word from the exporter the
    // player sends it through the ordinary image path, where it decodes
    // perfectly and loses every stop of range above white — a sky that casts
    // no light, with nothing anywhere saying why.
    const jpeg = join(projectPath, ASSETS_DIR, 'textures', 'gain.jpg');
    await writeFile(
      jpeg,
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.from('hdrgm:Version', 'latin1')]),
    );

    const outputDir = join(projectPath, '..', 'out-encodings');
    await exportInto(projectPath, profile({ includeAllAssets: true }), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    const manifest = await scanAssets(registries, projectPath);
    const gain = assertDefined(manifest.assets.find((asset) => asset.path.endsWith('gain.jpg')), 'the Ultra HDR image');
    expect(build.assetSettings[gain.id]).toMatchObject({ kind: 'texture', encoding: 'ultrahdr' });
    expect(build.assetSettings['tex-used']).toMatchObject({ kind: 'texture', encoding: 'sdr' });
  });

  it('says when a name of the project will not be published by GitHub Pages', async () => {
    // Jekyll leaves out every path starting with "_", at any depth.
    const { projectPath, templateRoot } = await makeProject();
    await writeAsset(projectPath, `${ASSETS_DIR}/_shared/stone.png`, 'tex-stone', 'texture');
    const outputDir = join(projectPath, '..', 'out-underscore');

    const plain = await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    expect(plain.warnings).toEqual([]);

    const result = await exportInto(projectPath, profile({ includeAllAssets: true }), outputDir, [
      templateRoot,
    ]);
    expect(result.warnings.join('\n')).toMatch(/\.nojekyll file: game\/assets\/_shared\/stone\./);
  });

  it('ships every asset when the profile asks for it', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-all');

    const result = await exportInto(
      projectPath,
      profile({ includeAllAssets: true }),
      outputDir,
      [templateRoot],
    );

    // Unreal's "cook everything": a script can load an asset by name, which no
    // static walk of the scene can see.
    expect(result.assetCount).toBe(4);
    const shipped = await readdir(join(outputDir, 'game', 'assets', 'textures'));
    expect(shipped.map((file) => file.replace(/\.[0-9a-f]{8}\./, '.')).sort()).toEqual([
      'sky.hdr',
      'spare.png',
      'used.png',
    ]);
  });

  it('refuses to write into the project, and leaves its assets and scenes as they were', async () => {
    // The export empties the build's `assets/` and `scenes/`, which in the
    // project's own folder are the project's.
    const { projectPath, templateRoot } = await makeProject();
    const before = await readdir(join(projectPath, ASSETS_DIR, 'textures'));

    await expect(exportInto(projectPath, profile(), projectPath, [templateRoot])).rejects.toThrow(
      /project itself/,
    );
    expect(await readdir(join(projectPath, ASSETS_DIR, 'textures'))).toEqual(before);
    expect(await readdir(join(projectPath, SCENES_DIR))).toContain('main.scene.json');
  });

  it('refuses a player that does not say what its modules are, or says it badly', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-modules');
    const exported = () => exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const table = join(templateRoot, 'player', 'modules.json');

    await writeFile(table, '[{ "id": "sparks" }]', 'utf8');
    await expect(exported()).rejects.toThrow(/modules\.json\n0\.needs: [\s\S]*npm run build:web/);

    // One built before the player was cut into its modules.
    await rm(table);
    await expect(exported()).rejects.toThrow(/modules\.json[\s\S]*npm run build:web/);
    await expect(readdir(outputDir)).rejects.toThrow('ENOENT');
  });

  it('refuses when the player has not been built', async () => {
    const { projectPath } = await makeProject();
    await expect(
      exportInto(projectPath, profile(), join(projectPath, '..', 'out-none'), []),
    ).rejects.toThrow(/has not been built/);
  });
});

/*
 * One `<base>` carries every URL in the build — the player bundle, the favicon,
 * the JSON documents, the assets and the script bundle are all resolved against
 * the document. So what this describes is the whole of the base URL feature,
 * and the page is the only place it can be got wrong.
 */
describe('a profile that names a scene the project no longer has', () => {
  /*
   * A profile is written once; the scenes it names live in the Finder, where
   * one can be deleted or moved out months later. Refusing the whole export for
   * that would mean the author cannot ship the levels that are still there —
   * so it is a warning, in the same place the missing-asset warnings go.
   *
   * This is what lets a deletion stop rewriting build profiles: the export was
   * always going to have to survive an id with no file, because a deletion in
   * the Finder never went through the editor. See `sceneOperations.test.ts`.
   */
  it('warns and ships the scenes that are left', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out');
    const scene = unwrap(decodeScene(
      registries,
      await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8'),
    ), 'Scene file');

    const result = await exportInto(
      projectPath,
      profile({ scenes: [scene.id, fixedId('scene', 'a-scene-that-was-deleted')] }),
      outputDir,
      [templateRoot],
    );

    expect(result.sceneCount).toBe(1);
    expect(result.warnings.join(' ')).toMatch(/a-scene-that-was-deleted/);
    // And the build is a build: the scene that is left is there, and it is the
    // one the manifest names first.
    const build = await buildOf(outputDir);
    expect(build.scenes.map(({ id }) => id)).toEqual([scene.id]);
    expect(await readdir(join(outputDir, 'game', 'scenes'))).toEqual([
      sceneAt(build).path.slice('scenes/'.length),
    ]);
  });

  /*
   * None of them resolving is different in kind. A folder with no `scene.json`
   * is a black page rather than a message, so that one does refuse.
   */
  it('refuses when none of them is left', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out');

    await expect(
      exportInto(
        projectPath,
        profile({ scenes: [fixedId('scene', 'gone'), fixedId('scene', 'also-gone')] }),
        outputDir,
        [templateRoot],
      ),
    ).rejects.toThrow(/no scene/i);
  });
});

describe('base URL', () => {
  /** The page, less what it asks ahead for: every build has some, whatever its base. */
  const indexOf = async (outputDir: string): Promise<string> =>
    (await readFile(join(outputDir, 'index.html'), 'utf8')).replace(/\n *<link rel="(?:module)?preload"[^>]*>/g, '');

  it('leaves the page untouched when no base is set', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-none');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // Byte for byte the template but for its title: an empty base is what
    // every build produced before this field existed, and it has to stay that.
    expect(await indexOf(outputDir)).toBe(PAGE);
  });

  it('treats "." and "./" as no base at all', async () => {
    const { projectPath, templateRoot } = await makeProject();
    for (const [index, basePath] of ['.', './', '  '].entries()) {
      const outputDir = join(projectPath, '..', `out-dot-${index}`);
      await exportInto(projectPath, profile({ basePath }), outputDir, [templateRoot]);
      // All three resolve against the document, which is what the untagged page
      // already does. A tag saying so would be a difference with no effect.
      expect(await indexOf(outputDir)).toBe(PAGE);
    }
  });

  it('writes the base ahead of every URL the page carries', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-root');

    await exportInto(projectPath, profile({ basePath: '/' }), outputDir, [templateRoot]);

    const html = await indexOf(outputDir);
    expect(html).toContain('<base href="/" />');
    // Ahead of them, because a base only governs what follows it.
    expect(html.indexOf('<base')).toBeLessThan(html.indexOf('<link rel="icon"'));
    expect(html.indexOf('<base')).toBeLessThan(html.indexOf('<script type="module"'));
  });

  it('adds the trailing slash a base cannot do without', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-sub');

    await exportInto(projectPath, profile({ basePath: '/games/demo' }), outputDir, [templateRoot]);

    // Without it, `assets/x.png` resolves to `/games/assets/x.png` — one level
    // too high, and every file in the build a 404.
    expect(await indexOf(outputDir)).toContain('<base href="/games/demo/" />');
  });

  it('writes a base carrying $ literally', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-dollar');

    await exportInto(projectPath, profile({ basePath: 'https://host/v$1/' }), outputDir, [
      templateRoot,
    ]);

    // `String.replace` reads `$1` out of a replacement *string* and writes the
    // captured group in its place. This is the test that keeps the replacer a
    // function.
    expect(await indexOf(outputDir)).toContain('<base href="https://host/v$1/" />');
  });

  it('warns about an absolute base, protocol-relative included', async () => {
    const { projectPath, templateRoot } = await makeProject();

    for (const [index, basePath] of ['http://localhost:8080', '//cdn.example.com'].entries()) {
      const outputDir = join(projectPath, '..', `out-abs-${index}`);
      const result = await exportInto(projectPath, profile({ basePath }), outputDir, [
        templateRoot,
      ]);
      expect(await indexOf(outputDir)).toContain(`<base href="${basePath}/" />`);
      // Conditional, not a verdict: the exporter does not know which origin the
      // page will be served from, so it cannot say this one is a different one.
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toMatch(/Access-Control-Allow-Origin/);
    }
  });

  it('does not warn about a base that stays on one origin', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-rel');

    const base = profile({ basePath: '/games/demo/' });
    const result = await exportInto(projectPath, base, outputDir, [
      templateRoot,
    ]);

    expect(result.warnings).toEqual([]);
  });

  it('refuses a base carrying a query or a fragment, before writing anything', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-query');

    // Normalizing would run straight through it and produce `?v=1/`.
    await expect(
      exportInto(projectPath, profile({ basePath: '/app?v=1' }), outputDir, [templateRoot]),
    ).rejects.toThrow(/query or a fragment/);
    // Refused before the folder was touched, so the author is not left with a
    // half-written build to clean up.
    await expect(readdir(outputDir)).rejects.toThrow();
  });

  it('drops the base of a previous export when the field is cleared', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-again');

    await exportInto(projectPath, profile({ basePath: '/demo/' }), outputDir, [templateRoot]);
    expect(await indexOf(outputDir)).toContain('<base');

    // The copy overwrites `index.html` with the pristine template, so nothing
    // is left of the last base. Nothing else guarantees that.
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    expect(await indexOf(outputDir)).toBe(PAGE);
  });

  it('titles the page after the game, as text', async () => {
    // What a tab shows before any script has run, and what a link preview
    // shows, which runs none. Every game used to be "Studio Build" there.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-title');

    await exportInto(
      projectPath,
      profile({ title: 'Tom & Jerry <3 $& more', basePath: '/demo/' }),
      outputDir,
      [templateRoot],
    );
    const html = await indexOf(outputDir);
    expect(html).toContain('<title>Tom &amp; Jerry &lt;3 $&amp; more</title>');
    expect(html).toContain('<base href="/demo/" />');
    expect(html).not.toContain('Studio Build');

    // No title of its own: the project's name, rather than a tab saying nothing.
    await exportInto(projectPath, profile({ title: '  ' }), outputDir, [templateRoot]);
    expect(await indexOf(outputDir)).toContain('<title>Export Test</title>');
  });

  it('refuses a player page with no head to put the base in', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await writeFile(
      join(templateRoot, 'player', 'index.html'),
      '<!doctype html><body></body>',
      'utf8',
    );

    await expect(
      exportInto(projectPath, profile({ basePath: '/' }), join(projectPath, '..', 'out-nohead'), [
        templateRoot,
      ]),
    ).rejects.toThrow(/no <head>/);
  });
});

/*
 * `.gltf` and `.obj` name their companions inside the file, not by asset id, so
 * nothing the scene references accounts for them. A build that shipped the
 * model without them would load and draw nothing.
 */
describe('models that come with other files', () => {
  it('ships a glTF with its buffer and its images', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const models = join(projectPath, ASSETS_DIR, 'models', 'Tri');
    await mkdir(join(models, 'maps'), { recursive: true });
    await writeFile(join(models, 'Tri.bin'), 'binary', 'utf8');
    await writeFile(join(models, 'maps', 'albedo.png'), 'png', 'utf8');
    await writeAsset(
      projectPath,
      `${ASSETS_DIR}/models/Tri/Tri.gltf`,
      'model-tri',
      'model',
    );
    // Overwrite the placeholder body with a document that names its companions.
    await writeFile(
      join(models, 'Tri.gltf'),
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: 'Tri.bin' }],
        images: [{ uri: 'maps/albedo.png' }, { uri: 'data:image/png;base64,AAAA' }],
      }),
      'utf8',
    );

    const scene = unwrap(decodeScene(
      registries,
      await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8'),
    ), 'Scene file');
    const entityId = assertDefined([...scene.entities.keys()][0], 'the first entity');
    putComponent(scene, entityId, { ...modelType.create(), assetId: fixedId('asset', 'model-tri') });
    await writeFile(
      join(projectPath, SCENES_DIR, 'main.scene.json'),
      serializeScene(registries, scene),
      'utf8',
    );

    const outputDir = join(projectPath, '..', 'out-gltf');
    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    // A data URI is already inside the file and is not a path to copy.
    expect(result.warnings).toEqual([]);

    /*
     * One folder for the model and everything it names, named by all of them.
     * The side files keep their names — they are written *inside* the `.gltf`,
     * relative to it — and the folder is what carries the hash.
     */
    const model = assertDefined((await buildOf(outputDir)).assets['model-tri'], 'the model in the build');
    expect(model).toMatch(/^assets\/models\/Tri\/Tri\.[0-9a-f]{8}\/Tri\.gltf$/);
    const shipped = join(inGame(outputDir, model), '..');
    expect(await readFile(join(shipped, 'Tri.bin'), 'utf8')).toBe('binary');
    expect(await readFile(join(shipped, 'maps', 'albedo.png'), 'utf8')).toBe('png');
    expect((await listOf(outputDir)).files.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        `game/${model}`,
        `game/${model.replace('Tri.gltf', 'Tri.bin')}`,
        `game/${model.replace('Tri.gltf', 'maps/albedo.png')}`,
      ]),
    );
    expect((await verifyBuild(outputDir)).ok).toBe(true);

    /*
     * A side file edited after an export used to keep its URL, the model's
     * name did not change, and a visitor who had seen the model was served the
     * old texture from the cache. Any of them changing is a new folder.
     */
    await writeFile(join(models, 'maps', 'albedo.png'), 'repainted', 'utf8');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const repainted = assertDefined((await buildOf(outputDir)).assets['model-tri'], 'the repainted model');
    expect(repainted).not.toBe(model);
    expect(await readFile(join(inGame(outputDir, repainted), '..', 'maps', 'albedo.png'), 'utf8')).toBe(
      'repainted',
    );
  });

  it('ships nothing a model names outside its own folder', async () => {
    // `%2e%2e` decodes to `..`. The name was checked before it was decoded, so
    // the export copied a file from beside the project into the build — and,
    // the same name joined onto the output, wrote it beside the build too.
    const { projectPath, templateRoot } = await makeProject();
    await writeFile(join(projectPath, '..', 'secret.txt'), 'private', 'utf8');
    await writeAsset(projectPath, `${ASSETS_DIR}/models/Tri.gltf`, 'model-tri', 'model');
    await writeFile(
      join(projectPath, ASSETS_DIR, 'models', 'Tri.gltf'),
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: '%2e%2e/%2e%2e/%2e%2e/secret.txt' }],
      }),
      'utf8',
    );
    const scene = unwrap(decodeScene(
      registries,
      await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8'),
    ), 'Scene file');
    const entityId = assertDefined([...scene.entities.keys()][0], 'the first entity');
    putComponent(scene, entityId, { ...modelType.create(), assetId: fixedId('asset', 'model-tri') });
    await writeFile(join(projectPath, SCENES_DIR, 'main.scene.json'), serializeScene(registries, scene), 'utf8');

    const outputDir = join(projectPath, '..', 'out', 'reaching');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const listed = (await listOf(outputDir)).files.map((file) => file.path);
    expect(listed.some((path) => path.endsWith('secret.txt'))).toBe(false);
    // `out/reaching/assets/models` climbed three times is `out/`.
    expect(await readdir(join(projectPath, '..', 'out'))).toEqual(['reaching']);
  });

  it('says so when a companion is named but missing', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await writeAsset(projectPath, `${ASSETS_DIR}/models/Gone.gltf`, 'model-gone', 'model');
    await writeFile(
      join(projectPath, ASSETS_DIR, 'models', 'Gone.gltf'),
      JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'Gone.bin' }] }),
      'utf8',
    );

    const scene = unwrap(decodeScene(
      registries,
      await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8'),
    ), 'Scene file');
    const entityId = assertDefined([...scene.entities.keys()][0], 'the first entity');
    putComponent(scene, entityId, { ...modelType.create(), assetId: fixedId('asset', 'model-gone') });
    await writeFile(join(projectPath, SCENES_DIR, 'main.scene.json'), serializeScene(registries, scene), 'utf8');

    const outputDir = join(projectPath, '..', 'out-missing');
    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // A silent half-export is the thing to avoid: the build runs and the model
    // is simply not there.
    expect(result.warnings.join(' ')).toMatch(/Gone\.bin/);
  });
});

/*
 * Nothing said what a build contained. A CI job publishing one could not tell a
 * complete folder from a half-copied one, and nobody could tell a published
 * folder from a published folder with one file swapped.
 */
describe('the list of what an export wrote', () => {
  it('names the player, the scenes, the assets and the manifest itself', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-files');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    const listed = (await listOf(outputDir)).files;
    const paths = listed.map((file) => file.path);

    // The player arrives as a directory, so the exporter never names its files
    // one by one: they are read off the template, which holds nothing else —
    // never off the output folder, which holds whatever the author keeps there.
    expect((await listOf(outputDir)).formatVersion).toBe(1);
    expect(paths).toContain('index.html');
    expect(paths).toContain('player/player.js');
    // What the player says of itself to an export, and to nobody else.
    expect(paths).not.toContain('modules.json');
    expect(paths).toContain(`game/${sceneAt(build).path}`);
    expect(paths).toContain(`game/${assertDefined(build.assets['tex-used'], 'the used texture')}`);
    // Itself included, and that is what a file of its own buys: a manifest
    // cannot carry its own digest, so `build.json` could not be checked while
    // this list lived inside it.
    expect(paths).toContain(BUILD_LAYOUT.manifest);
    // Everything but the list, which is the one file that cannot describe
    // itself.
    expect(paths).not.toContain(BUILD_FILES_NAME);

    for (const file of listed) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThan(0);
    }
    // Sorted, so re-exporting an unchanged project writes the same bytes.
    expect(paths).toEqual([...paths].sort());

    expect(await verifyBuild(outputDir)).toEqual({
      ok: true,
      missing: [],
      changed: [],
      unexpected: [],
    });
  });

  it('fails when a byte of the player changes after the export', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-tampered');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const page = join(outputDir, 'index.html');
    await writeFile(page, `${await readFile(page, 'utf8')}<!-- -->`, 'utf8');

    const verified = await verifyBuild(outputDir);
    expect(verified.ok).toBe(false);
    expect(verified.changed).toEqual(['index.html']);
  });

  it('fails when the manifest itself is edited', async () => {
    // The reason the list is a file of its own rather than a field of
    // `build.json`: nothing can hash a document that holds its own hash, so a
    // manifest carrying the list could never be checked.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-manifest-edit');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const manifest = join(outputDir, ...BUILD_LAYOUT.manifest.split('/'));
    const build = await buildOf(outputDir);
    await writeFile(manifest, JSON.stringify({ ...build, title: 'Something Else' }), 'utf8');

    expect((await verifyBuild(outputDir)).changed).toEqual([BUILD_LAYOUT.manifest]);
  });

  it('names what has gone missing and what has appeared', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-moved');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    await rm(join(outputDir, 'player', 'player.js'));
    await writeFile(join(outputDir, 'player', 'analytics.js'), 'fetch("//elsewhere")', 'utf8');
    // Beside the build rather than in it: the author's, like a README. The
    // player cannot reach it without a change to the page or the manifest,
    // and both are listed.
    await writeFile(join(outputDir, 'notes.txt'), 'todo', 'utf8');

    const verified = await verifyBuild(outputDir);
    expect(verified.missing).toEqual(['player/player.js']);
    // Neither missing nor altered, and reported anyway: a file that appeared
    // among the player's after the export is what an injected one looks like.
    expect(verified.unexpected).toEqual(['player/analytics.js']);
  });

  it('reports a link inside the build, which can point anywhere', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-linked');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const elsewhere = join(projectPath, '..', 'elsewhere.js');
    await writeFile(elsewhere, '// not the player', 'utf8');

    await symlink(elsewhere, join(outputDir, 'player', 'extra.js'));
    await rm(join(outputDir, 'favicon.svg'), { force: true });
    await rm(join(outputDir, 'index.html'));
    await symlink(elsewhere, join(outputDir, 'index.html'));

    const verified = await verifyBuild(outputDir);
    expect(verified.unexpected).toEqual(['player/extra.js']);
    // Whatever it points at, a host serves something other than what was written.
    expect(verified.changed).toEqual(['index.html']);
  });

  it('refuses to check against a list that is not one', async () => {
    // The list is in the folder being verified, so it is the one input a
    // verifier has no reason to trust. Cast rather than read, it sent the
    // verifier hashing files outside the build, or crashed it.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-badlist');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const digest = 'a'.repeat(64);

    for (const broken of [
      { formatVersion: 1, files: [{ path: '../../etc/passwd', bytes: 1, sha256: digest }] },
      { formatVersion: 1, files: [{ path: 'index.html', bytes: 1, sha256: 'not a digest' }] },
      { formatVersion: 1, files: [{ path: 'index.html', bytes: -1, sha256: digest }] },
      {
        formatVersion: 1,
        files: [
          { path: 'page.js', bytes: 1, sha256: digest },
          { path: 'Page.js', bytes: 1, sha256: digest },
        ],
      },
      // What an export walked out of the folder before the list had a format.
      { files: [{ path: 'index.html', bytes: 1, sha256: digest }] },
    ]) {
      await writeFile(join(outputDir, BUILD_FILES_NAME), JSON.stringify(broken), 'utf8');
      await expect(verifyBuild(outputDir)).rejects.toThrow(/cannot be checked against/);
    }
  });

  it('takes back a scene it no longer ships, so the folder holds this export alone', async () => {
    /*
     * The list is the plan, so a stale scene would not be in it — but it would
     * still be in the folder, published with the build and reported by every
     * verification after. The export takes back whatever its own folders hold
     * that this build does not.
     */
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-stale');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // What a scene deleted or renamed in the project leaves behind.
    const scenes = join(outputDir, 'game', 'scenes');
    await writeFile(join(scenes, 'a-scene-since-deleted.1a2b3c4d.json'), '{}', 'utf8');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(await readdir(scenes)).not.toContain('a-scene-since-deleted.1a2b3c4d.json');
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });

  it('refuses to verify a folder that carries no list', async () => {
    // "This cannot be verified" is a different answer from "this does not
    // verify", and collapsing the two would report an ordinary folder as a
    // tampered build.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-nolist');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    await rm(join(outputDir, BUILD_FILES_NAME));

    await expect(verifyBuild(outputDir)).rejects.toThrow(/nothing to check it against/);
  });
});

/*
 * The folder an export writes into is often a repository published as it is —
 * GitHub Pages serves a branch — so it holds the author's `.git/`, README,
 * CNAME and a `.DS_Store` beside the build. The list used to be a walk of the
 * whole folder: `.git/` went into it, every commit changed it, and its 27 MB
 * were reported as the player's weight.
 */
describe('a folder the build shares with its author', () => {
  async function seedRepository(outputDir: string): Promise<Map<string, string>> {
    const files = new Map([
      ['.git/HEAD', 'ref: refs/heads/main\n'],
      ['.git/objects/ab/cdef', 'blob'],
      ['README.md', '# Demo\n'],
      ['CNAME', 'game.example.com\n'],
      ['.DS_Store', 'finder'],
    ]);
    for (const [path, text] of files) {
      const file = join(outputDir, ...path.split('/'));
      await mkdir(join(file, '..'), { recursive: true });
      await writeFile(file, text, 'utf8');
    }
    return files;
  }

  it("leaves the author's files out of the list, and where they were", async () => {
    const { projectPath, templateRoot } = await makeProject();
    const clean = join(projectPath, '..', 'out-clean');
    const shared = join(projectPath, '..', 'out-shared');
    const seeded = await seedRepository(shared);

    const alone = await exportInto(projectPath, profile(), clean, [templateRoot]);
    const beside = await exportInto(projectPath, profile(), shared, [templateRoot]);

    const listed = (await listOf(shared)).files.map((file) => file.path);
    for (const [path, text] of seeded) {
      expect(listed).not.toContain(path);
      expect(await readFile(join(shared, ...path.split('/')), 'utf8')).toBe(text);
    }
    // What the author keeps beside a build weighs nothing in it.
    expect(beside.size).toEqual(alone.size);
    expect(await verifyBuild(shared)).toEqual({ ok: true, missing: [], changed: [], unexpected: [] });
  });

  it('writes the same list after the author commits', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-committed');
    await seedRepository(outputDir);
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const before = await readFile(join(outputDir, BUILD_FILES_NAME), 'utf8');

    // What a commit does to the folder.
    await writeFile(join(outputDir, '.git', 'HEAD'), 'ref: refs/heads/release\n', 'utf8');
    await mkdir(join(outputDir, '.git', 'objects', '12'), { recursive: true });
    await writeFile(join(outputDir, '.git', 'objects', '12', '3456'), 'commit', 'utf8');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(await readFile(join(outputDir, BUILD_FILES_NAME), 'utf8')).toBe(before);
  });
});

describe('what a re-export takes back', () => {
  it('a chunk of the player it no longer ships', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-chunk');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // What an older build of the player leaves behind: Vite names a chunk by
    // its content, so the next one lands beside it rather than over it.
    await writeFile(join(outputDir, 'player', 'index-OLD.js'), '// last week', 'utf8');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(await readdir(join(outputDir, 'player'))).toEqual(['player.js']);
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });

  it('the one file of a kind the project no longer has an asset of', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-noprograms');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    await writeFile(join(outputDir, 'game', 'programs.1a2b3c4d.json'), '{}', 'utf8');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect((await readdir(join(outputDir, 'game'))).sort()).toEqual(['assets', 'build.json', 'scenes']);
    expect((await buildOf(outputDir)).bundles).toEqual({});
  });

  it('a folder spelled differently by the previous build', async () => {
    // A folder renamed from `TEXTURES` to `textures` in the project keeps its
    // old spelling on a volume that ignores case, and the write lands in it —
    // so the build works on the author's disk, and the host, which does not
    // ignore case, answers 404 for every texture.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-case');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const assets = join(outputDir, 'game', 'assets');
    // In two steps, so a volume that ignores case renames it at all.
    await rename(join(assets, 'textures'), join(assets, 'renaming'));
    await rename(join(assets, 'renaming'), join(assets, 'TEXTURES'));

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(await readdir(assets)).toContain('textures');
    expect(await readdir(assets)).not.toContain('TEXTURES');
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });
});

/** Every file under a folder with its bytes, to prove an export that failed changed nothing. */
async function snapshot(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const walk = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(directory, entry.name), path);
      else files[path] = (await readFile(join(directory, entry.name))).toString('base64');
    }
  };
  await walk(root, '');
  return files;
}

/*
 * Everything is planned before anything is written, so whatever stops an
 * export stops it while the folder still holds the previous build, whole.
 * A script that did not compile used to be found after `assets/` and
 * `scenes/` had been replaced.
 */
describe('an export that cannot finish', () => {
  it('leaves the folder as it was when the one file of a kind cannot be made', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-broken');
    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    const before = await snapshot(outputDir);

    await addProgram(projectPath, fixedId('asset', 'program-broken'), 'wrong turn');
    // And a texture that changed, so there is something an early write would replace.
    await writeFile(join(projectPath, ASSETS_DIR, 'textures', 'used.png'), 'repainted', 'utf8');

    await expect(exportInto(projectPath, profile(), outputDir, [templateRoot])).rejects.toThrow(
      /did not compile/,
    );
    expect(await snapshot(outputDir)).toEqual(before);
  });
});

/*
 * What a build needs that no slot of a scene says it needs. Each of these
 * worked in Play, which runs the whole project, and went missing from the thing
 * people download.
 */
describe('what a scene needs beyond its slots', () => {
  /**
   * The same for a type no module defines, which has no place in a document: it
   * is the file's own table, kept as found, and the file is where it is put.
   */
  async function addUnknownToMainScene(
    projectPath: string,
    component: Record<string, unknown> & { id: string; type: string },
  ): Promise<void> {
    const file = join(projectPath, SCENES_DIR, 'main.scene.json');
    const written = JSON.parse(await readFile(file, 'utf8'));
    const entityId = assertDefined(Object.keys(written.entities)[0], 'the first entity');
    written.components[component.type] = { [entityId]: { [component.id]: component } };
    written.componentVersions[component.type] = 1;
    await writeFile(file, JSON.stringify(written), 'utf8');
  }

  it('ships an asset a program was handed in the inspector, and leaves a sentence alone', async () => {
    const { projectPath, templateRoot } = await makeProject();
    // The spare texture is named by nothing else in the project.
    await addProgram(projectPath, DOOR, 'x', { texture: 'tex-spare', greeting: 'Hello' });
    const outputDir = join(projectPath, '..', 'out-handed');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect((await buildOf(outputDir)).assets['tex-spare']).toMatch(/^assets\/textures\/spare\./);
    // A string that names no asset is not a reference to a missing one.
    expect(result.warnings).toEqual([]);
  });

  it('ships the loading scene, listed in the profile or not', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const loading = createStarterScene(registries);
    loading.name = 'Loading';
    await writeFile(join(projectPath, SCENES_DIR, 'loading.scene.json'), serializeScene(registries, loading), 'utf8');
    await setProjectSetting(projectPath, scenesLoading, loading.id);
    const outputDir = join(projectPath, '..', 'out-loading');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    expect(build.settings['scenes.loading']).toBe(loading.id);
    // Last, so it is never taken for the entry.
    expect(build.scenes.map(({ id }) => id).at(-1)).toBe(loading.id);
    expect(sceneAt(build).name).toBe('main');
    expect(result.sceneCount).toBe(2);
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });

  it('says so when the loading scene is gone, and names none', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await setProjectSetting(projectPath, scenesLoading, fixedId('scene', 'scene-deleted-in-the-finder'));
    const outputDir = join(projectPath, '..', 'out-noloading');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(result.warnings.join(' ')).toMatch(/loading scene \(scene-deleted-in-the-finder\)/);
    // `null`, the default, is no override: the build has none.
    expect((await buildOf(outputDir)).settings).not.toHaveProperty('scenes.loading');
  });

  it('ships the persistent scenes with every profile, after its scenes and the loading scene, their assets with them', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const hud = fixedId('asset', 'model-hud');
    await writeAsset(projectPath, `${ASSETS_DIR}/models/Hud.gltf`, hud, 'model');
    await writeFile(join(projectPath, ASSETS_DIR, 'models', 'Hud.gltf'), JSON.stringify({ asset: { version: '2.0' } }), 'utf8');
    const persistent = await writeScene(projectPath, 'Hud', hud);
    const loading = await writeScene(projectPath, 'Loading');
    await setProjectSetting(projectPath, scenesLoading, loading);
    await setProjectSetting(projectPath, scenesPersistent, [persistent]);
    const outputDir = join(projectPath, '..', 'out-persistent');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    expect(build.scenes.map(({ id }) => id)).toEqual([await mainSceneId(projectPath), loading, persistent]);
    expect(build.settings['scenes.persistent']).toEqual([persistent]);
    expect(build.assets[hud]).toMatch(/^assets\/models\/Hud\./);
    expect(result.warnings).toEqual([]);
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });

  it('ships a persistent scene the profile ticks once', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const main = await mainSceneId(projectPath);
    const persistent = await writeScene(projectPath, 'Hud');
    await setProjectSetting(projectPath, scenesPersistent, [persistent]);
    const outputDir = join(projectPath, '..', 'out-ticked');

    await exportInto(projectPath, profile({ scenes: [main, persistent] }), outputDir, [templateRoot]);

    expect((await buildOf(outputDir)).scenes.map(({ id }) => id)).toEqual([main, persistent]);
  });

  it('says a persistent scene the project lacks, and lists only those it ships: none, no key', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const persistent = await writeScene(projectPath, 'Hud');
    const gone = fixedId('scene', 'scene-deleted-in-the-finder');
    await setProjectSetting(projectPath, scenesPersistent, [gone, persistent]);

    const result = await exportInto(projectPath, profile(), join(projectPath, '..', 'out-gone'), [templateRoot]);

    expect(result.warnings).toEqual([
      'The persistent scene (scene-deleted-in-the-finder) is not in the project any more, so this build runs without it.',
    ]);
    expect((await buildOf(join(projectPath, '..', 'out-gone'))).settings['scenes.persistent']).toEqual([persistent]);

    await setProjectSetting(projectPath, scenesPersistent, [gone]);
    await exportInto(projectPath, profile(), join(projectPath, '..', 'out-none'), [templateRoot]);
    expect((await buildOf(join(projectPath, '..', 'out-none'))).settings).not.toHaveProperty('scenes.persistent');
  });

  it('says when the entry scene is persistent', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await setProjectSetting(projectPath, scenesPersistent, [await mainSceneId(projectPath)]);

    const result = await exportInto(projectPath, profile(), join(projectPath, '..', 'out-entry'), [templateRoot]);

    expect(result.warnings).toEqual([
      'The entry scene "main" is persistent: this build runs it as the active scene, and its first switch replaces it.',
    ]);
  });

  it('says when a scene holds a component this editor cannot see into', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await addUnknownToMainScene(projectPath, { id: 'c1', type: 'plugin.flicker', sprite: 'tex-flame' });
    const outputDir = join(projectPath, '..', 'out-plugin');

    const result = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    expect(result.warnings.join(' ')).toMatch(/Scene "main" uses plugin\.flicker/);
  });
});

/*
 * A file is asked for once the one that names it has come: the modules after
 * the manifest, then the scene, then the scripts, a round trip each on a
 * network that is the slowest part of a first frame. An export knows them all,
 * so its page asks for them at once.
 */
describe('what the page asks ahead for', () => {
  const pageOf = (outputDir: string): Promise<string> => readFile(join(outputDir, BUILD_LAYOUT.page), 'utf8');

  it('is all its first frame waits for, and nothing a first use loads or another scene needs', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const persistent = await writeScene(projectPath, 'hud');
    const level = await writeScene(projectPath, 'level');
    await setProjectSetting(projectPath, scenesPersistent, [persistent]);
    await addToMainScene(projectPath, samplesCore.relayType.create());
    await addProgram(projectPath, DOOR, 'x');
    const outputDir = join(projectPath, '..', 'out-ahead');

    await exportInto(projectPath, profile({ scenes: [await mainSceneId(projectPath), level] }), outputDir, [templateRoot]);

    const { scenes, bundles } = await buildOf(outputDir);
    const pathOf = (name: string) => assertDefined(scenes.find((scene) => scene.name === name), name).path;
    const tags = [...(await pageOf(outputDir)).matchAll(/<link rel="(?:module)?preload"[^>]*>/g)].map(([tag]) => tag);
    expect(tags).toEqual([
      '<link rel="modulepreload" crossorigin href="player/trails.js" />',
      '<link rel="modulepreload" crossorigin href="player/shared.js" />',
      '<link rel="modulepreload" crossorigin href="player/sparks.js" />',
      '<link rel="modulepreload" crossorigin href="player/flares.js" />',
      '<link rel="preload" as="fetch" crossorigin href="game/build.json" />',
      `<link rel="preload" as="fetch" crossorigin href="game/${pathOf('main')}" />`,
      `<link rel="preload" as="fetch" crossorigin href="game/${pathOf('hud')}" />`,
      `<link rel="preload" as="fetch" crossorigin href="game/${assertDefined(bundles['sample.program'], 'the programs')}" />`,
    ]);
  });

  it('is named under the base, and past what a browser looks for in the first bytes of a page', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-ahead-based');

    await exportInto(projectPath, profile({ basePath: '/games/demo' }), outputDir, [templateRoot]);

    const html = await pageOf(outputDir);
    const places = ['<base ', '<meta charset', '<link rel="preload"', '<script type="module"'].map((tag) => html.indexOf(tag));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
  });
});

/*
 * A kind may make one file of all its assets, as a project's scripts are
 * compiled into one: none of them is a file of the build then.
 */
describe('a kind whose assets ship as one file', () => {
  it('has it named by its content where the manifest says, weighed in its own row, each asset counted', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await addProgram(projectPath, DOOR, 'x');
    // Beside the one a scene names: a program may reach another by its id.
    await addProgram(projectPath, fixedId('asset', 'program-step'), 'y', null);
    const outputDir = join(projectPath, '..', 'out-bundle');

    const { assetCount, size } = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    const build = await buildOf(outputDir);
    const path = assertDefined(build.bundles['sample.program'], 'the programs in the build');
    expect(path).toMatch(/^programs\.[0-9a-f]{8}\.json$/);
    expect(JSON.parse(await readFile(inGame(outputDir, path), 'utf8'))).toEqual({ 'program-door': 'x', 'program-step': 'y' });
    expect(size.assets['sample.program']).toBe((await readFile(inGame(outputDir, path))).byteLength);
    expect(assetCount).toBe(5);
    expect(build.assets).not.toHaveProperty('program-door');
  });

  it('has none in a build whose scenes and prefabs name none of them, were one of them broken', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await addProgram(projectPath, fixedId('asset', 'program-broken'), 'wrong turn', null);
    const outputDir = join(projectPath, '..', 'out-unnamed');

    await exportInto(projectPath, profile(), outputDir, [templateRoot]);
    expect((await buildOf(outputDir)).bundles).toEqual({});

    await expect(exportInto(projectPath, profile({ includeAllAssets: true }), outputDir, [templateRoot])).rejects.toThrow('did not compile');
  });
});

/*
 * A game carries the modules it uses: what the others weigh is neither in its
 * folder nor on the way to whoever plays it. `modulesUsed` holds the rule; this
 * is what an export reads it off, and what it ships of it.
 */
describe('the modules of the player a build carries', () => {
  async function carried(projectPath: string, templateRoot: string, chosen = profile()) {
    const outputDir = join(projectPath, '..', 'out-modules');
    const { modules } = await exportInto(projectPath, chosen, outputDir, [templateRoot]);
    expect((await verifyBuild(outputDir)).ok).toBe(true);
    expect((await buildOf(outputDir)).modules).toEqual(modules.map(({ id }) => id));
    return { modules, files: (await readdir(join(outputDir, 'player'))).sort() };
  }

  it('are none where nothing asks for one: what no module lists ships alone', async () => {
    const { projectPath, templateRoot } = await makeProject();

    expect(await carried(projectPath, templateRoot)).toEqual({ modules: [], files: ['player.js'] });
  });

  it('are those of what its scenes hold and of a prefab only a program places, with what these need and what they load later', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const post = createEntity('Post', [samplesCore.relayType.create()]);
    const scene = createStarterScene(registries);
    insertEntity(scene, post);
    const prefab = await createPrefab(projectPath, prefabFromEntities('Post', scene, post.entity.id));
    await addProgram(projectPath, DOOR, 'x', { placed: prefab });

    expect(await carried(projectPath, templateRoot)).toEqual({
      modules: [
        { id: 'trails', because: 'sparks needs it' },
        { id: 'sparks', because: 'a scene or a prefab holds a sample.relay' },
        { id: 'flares', because: 'a scene or a prefab holds a sample.runner' },
      ],
      files: ['flares.js', 'player.js', 'shared.js', 'sparks.js', 'touch.js', 'trails.js'],
    });
  });

  it('are those the one file of a kind names a type of', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await addProgram(projectPath, DOOR, "place('sample.relay')");

    expect((await carried(projectPath, templateRoot)).modules).toContainEqual({ id: 'sparks', because: 'a script names "sample.relay"' });
  });

  it('are those of every asset’s kind, for a profile that ships them all', async () => {
    const { projectPath, templateRoot } = await makeProject();
    await addProgram(projectPath, DOOR, 'x', null);

    expect(await carried(projectPath, templateRoot, profile({ includeAllAssets: true }))).toEqual({
      modules: [{ id: 'flares', because: 'a sample.program asset ships' }],
      files: ['flares.js', 'player.js', 'shared.js'],
    });
  });
});

describe('a scene whose id is not a name', () => {
  it('ships inside the build all the same, named after the scene', async () => {
    // The id is read off the scene's own file, and it used to be the scene's
    // path in the build: `"id": "../../escaped"` wrote two folders above it.
    // It is only data now; the file is named after the scene and its content.
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-evil');
    const main = unwrap(decodeScene(
      registries,
      await readFile(join(projectPath, SCENES_DIR, 'main.scene.json'), 'utf8'),
    ), 'Scene file');
    const evil = { ...JSON.parse(serializeScene(registries, createStarterScene(registries))), id: '../../escaped' };
    await writeFile(join(projectPath, SCENES_DIR, 'evil.scene.json'), JSON.stringify(evil), 'utf8');

    const result = await exportInto(
      projectPath,
      profile({ scenes: [main.id, fixedId('scene', '../../escaped')] }),
      outputDir,
      [templateRoot],
    );

    expect(result.sceneCount).toBe(2);
    const shipped = sceneAt(await buildOf(outputDir), 1);
    expect(shipped).toMatchObject({ id: '../../escaped', name: 'evil' });
    expect(shipped.path).toMatch(/^scenes\/evil\.[0-9a-f]{8}\.json$/);
    expect(await readdir(join(projectPath, '..'))).not.toContain('escaped.json');
    expect((await verifyBuild(outputDir)).ok).toBe(true);
  });
});

describe('what ships through a link', () => {
  it('ships a symlinked asset as the file it points at', async () => {
    // `cp` copied the link itself: a build holding a pointer into the author's
    // disk, which the host serves as nothing.
    const { projectPath, templateRoot } = await makeProject();
    const library = join(projectPath, '..', 'library');
    await mkdir(library, { recursive: true });
    await writeFile(join(library, 'shared.png'), 'shared pixels', 'utf8');
    const linked = join(projectPath, ASSETS_DIR, 'textures', 'shared.png');
    await symlink(join(library, 'shared.png'), linked);
    await writeFile(
      `${linked}.meta.json`,
      sidecarText('tex-shared', 'texture'),
      'utf8',
    );

    const outputDir = join(projectPath, '..', 'out-link');
    await exportInto(projectPath, profile({ includeAllAssets: true }), outputDir, [templateRoot]);

    const shipped = inGame(
      outputDir,
      assertDefined((await buildOf(outputDir)).assets['tex-shared'], 'the shared texture in the build'),
    );
    expect((await lstat(shipped)).isSymbolicLink()).toBe(false);
    expect(await readFile(shipped, 'utf8')).toBe('shared pixels');
  });
});

/*
 * The first thing an author looks at after an export, and the one thing the
 * result could not answer: it counted scenes and assets, never bytes.
 */
describe('what the build weighs', () => {
  it('puts every file in one row, and the rows add up', async () => {
    const { projectPath, templateRoot } = await makeProject();
    const outputDir = join(projectPath, '..', 'out-size');

    const { size } = await exportInto(projectPath, profile(), outputDir, [templateRoot]);

    // The page, the bundle and `build.json`: what a build carries whatever is
    // in it.
    expect(size.player).toBeGreaterThan(0);
    expect(size.scenes).toBeGreaterThan(0);
    expect(size.assets['texture']).toBeGreaterThan(0);
    expect(size.assets['sample.signal']).toBeGreaterThan(0);
    // Nothing shipped of these, and the rows exist anyway: one per registered
    // kind, so a module's kind arrives here on its own. A program among them,
    // whose row is its one file's; a material's stays empty, being in `build.json`.
    expect(size.assets['model']).toBe(0);
    expect(size.assets['sample.program']).toBe(0);

    /*
     * The invariant that makes the breakdown worth reading. A set of numbers
     * that nearly adds up sends the reader looking for the rest, so anything a
     * row does not claim falls into `player` rather than into nothing.
     */
    const assets = Object.values(size.assets).reduce((sum, bytes) => sum + bytes, 0);
    expect(size.player + size.scenes + assets).toBe(size.total);

    // And the total is what the list says, since that is where it comes from —
    // minus the list itself, which cannot appear in it.
    const listed = (await listOf(outputDir)).files;
    expect(listed.reduce((sum, file) => sum + file.bytes, 0)).toBe(size.total);
  });
});
