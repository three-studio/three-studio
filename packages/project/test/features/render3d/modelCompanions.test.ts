import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  assertDefined,
  type AssetEntry,
  type AssetImportResult,
  type ImportPlanItem,
  type StagedFile,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import type { ProjectHost } from '../../../src/host';
import { createProject, type Project } from '../../../src/project';
import { builtInRegistries } from '../../registries';

const registries = builtInRegistries();
const host: ProjectHost = { registries, playerRoots: [], onAssetsChanged: () => undefined };

/*
 * A `.gltf` or `.obj` is not one file, and every operation that treats it as
 * one leaves the model broken: the geometry lives in a `.bin` the scene never
 * names, and the materials in a `.mtl` nothing tracks.
 */

/** What the dialog sends for these files when nothing was changed in it. */
const planFor = (files: readonly StagedFile[]): ImportPlanItem[] =>
  files.map((file) => ({
    fileId: file.id,
    folder: '',
    fileName: file.fileName,
    settings: assertDefined(file.settings, `the settings ${file.fileName} was staged with`),
  }));

/**
 * Stages files and imports them with the settings they were staged with.
 *
 * Through an import rather than around it: the companion walk is what these
 * tests are about, and it happens when a file is staged.
 */
async function importAssets(target: Project, sources: readonly string[]): Promise<AssetImportResult> {
  const { sessionId, files } = await target.openImport(sources, '');
  return target.commitImport(sessionId, planFor(files));
}

/** The one model an import brought in, as the project then lists it. */
async function only(target: Project, { imported }: AssetImportResult): Promise<AssetEntry> {
  const { manifest } = await target.listAssets();
  return assertDefined(manifest.assets.find((asset) => asset.id === imported[0]), 'the imported model');
}

/** A new project, with no asset yet. */
async function project(): Promise<Project> {
  return createProject(host, 'Companions', await mkdtemp(join(tmpdir(), 'studio-companions-')));
}

/** A glTF with an external buffer and an image one folder down. */
async function writeGltf(directory: string): Promise<string> {
  await mkdir(join(directory, 'maps'), { recursive: true });
  await writeFile(join(directory, 'Tri.bin'), 'buffer', 'utf8');
  await writeFile(join(directory, 'maps', 'albedo.png'), 'image', 'utf8');
  const file = join(directory, 'Tri.gltf');
  await writeFile(
    file,
    JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'Tri.bin' }],
      images: [{ uri: 'maps/albedo.png' }],
    }),
    'utf8',
  );
  return file;
}

/** An OBJ whose material library sits in a sub-folder, with a texture beside it. */
async function writeObj(directory: string): Promise<string> {
  await mkdir(join(directory, 'mats'), { recursive: true });
  await writeFile(join(directory, 'mats', 'wood.png'), 'image', 'utf8');
  await writeFile(
    join(directory, 'mats', 'Crate.mtl'),
    'newmtl Crate\nmap_Kd wood.png\n',
    'utf8',
  );
  const file = join(directory, 'Crate.obj');
  await writeFile(file, 'mtllib mats/Crate.mtl\nv 0 0 0\n', 'utf8');
  return file;
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (directory: string, prefix: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(directory, entry.name), path);
      else if (!entry.name.endsWith('.meta.json')) out.push(path);
    }
  };
  await walk(root, '');
  return out.sort();
}

describe('importing a model that comes with other files', () => {
  it('brings the buffer and the images, in the folders the model names them by', async () => {
    const source = await mkdtemp(join(tmpdir(), 'studio-source-'));
    const target = await project();

    const result = await importAssets(target, [await writeGltf(source)]);
    expect(result.imported).toHaveLength(1);

    const files = await listFiles(join(target.path, ASSETS_DIR));
    expect(files).toEqual([
      'models/Tri/Tri.bin',
      'models/Tri/Tri.gltf',
      'models/Tri/maps/albedo.png',
    ]);
  });

  it('follows an .mtl into its own folder, and its textures relative to it', async () => {
    const source = await mkdtemp(join(tmpdir(), 'studio-source-'));
    const target = await project();

    await importAssets(target, [await writeObj(source)]);

    // `map_Kd wood.png` inside `mats/Crate.mtl` means `mats/wood.png` — the
    // path is relative to the library, not to the model that names it.
    expect(await listFiles(join(target.path, ASSETS_DIR))).toEqual([
      'models/Crate/Crate.obj',
      'models/Crate/mats/Crate.mtl',
      'models/Crate/mats/wood.png',
    ]);
  });
});

describe('moving and deleting such a model', () => {
  it('takes its companions along when it moves', async () => {
    const source = await mkdtemp(join(tmpdir(), 'studio-source-'));
    const target = await project();
    const model = await only(target, await importAssets(target, [await writeGltf(source)]));

    await target.moveAsset(model.path, 'props');

    // Moving the `.gltf` alone leaves the geometry behind: the model loads to
    // an empty scene, and nothing says why.
    const files = await listFiles(join(target.path, ASSETS_DIR));
    expect(files).toContain('props/Tri/Tri.gltf');
    expect(files).toContain('props/Tri/Tri.bin');
    expect(files).toContain('props/Tri/maps/albedo.png');
    expect(files).not.toContain('models/Tri/Tri.bin');
    // The companions are listed where they went, without a look at the disk —
    // and so is every folder the move made for them.
    const { assets, folders } = (await target.listAssets()).manifest;
    expect(assets.map((asset) => asset.path)).toContain(`${ASSETS_DIR}/props/Tri/maps/albedo.png`);
    expect(folders.filter((folder) => folder.startsWith('props'))).toEqual(['props', 'props/Tri', 'props/Tri/maps']);

    // The id travels with the sidecar, so every scene reference still resolves.
    expect(assets.find((asset) => asset.kind === 'model')?.id).toBe(model.id);
  });

  it('takes its companions with it when it is deleted', async () => {
    const source = await mkdtemp(join(tmpdir(), 'studio-source-'));
    const target = await project();
    const model = await only(target, await importAssets(target, [await writeGltf(source)]));

    await target.removeAsset(model.path);

    // Otherwise a deleted model leaves its buffer and its textures behind, and
    // the textures come back as assets of their own on the next scan.
    expect(await listFiles(join(target.path, ASSETS_DIR))).toEqual([]);
    expect((await target.listAssets()).manifest.assets).toEqual([]);
  });
});

/*
 * `%2e%2e` is two dots as a URI spells them. The importer used to check a name
 * before decoding it, so this one passed as an ordinary file — and the import
 * copied whatever it named into the project, where the next export shipped it
 * as part of the model.
 */
describe('a model that names a file outside its own folder', () => {
  async function writeReachingGltf(): Promise<{ model: string; secret: string }> {
    const outside = await mkdtemp(join(tmpdir(), 'studio-outside-'));
    // Two folders down, so `../../secret.txt` names a file the author never chose.
    const folder = join(outside, 'downloads', 'pack');
    await mkdir(folder, { recursive: true });
    const secret = join(outside, 'secret.txt');
    await writeFile(secret, 'private', 'utf8');
    const model = join(folder, 'Tri.gltf');
    await writeFile(
      model,
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: '%2e%2e/%2e%2e/secret.txt' }],
      }),
      'utf8',
    );
    return { model, secret };
  }

  it('imports the model and nothing it reaches for', async () => {
    const { model } = await writeReachingGltf();
    const target = await project();

    const { sessionId, files } = await target.openImport([model], '');
    const staged = assertDefined(files[0], 'the staged model');
    expect(staged.companions).toEqual([]);
    // Not served to the preview either, under either spelling.
    expect(target.importFile(sessionId, staged.id, '../../secret.txt')).toBeNull();
    expect(target.importFile(sessionId, staged.id, '%2e%2e/%2e%2e/secret.txt')).toBeNull();

    await target.commitImport(sessionId, planFor(files));
    const everything = await listFiles(target.path);
    expect(everything.some((path) => path.endsWith('secret.txt'))).toBe(false);
  });
});

describe('what the model imports as', () => {
  it('reports the model, not its parts', async () => {
    const source = await mkdtemp(join(tmpdir(), 'studio-source-'));
    const target = await project();
    const result = await importAssets(target, [await writeGltf(source)]);

    // One entry in the browser, as Unity shows one Model asset — the buffer is
    // not something anyone places in a scene.
    expect(result.imported).toHaveLength(1);
    const model = await only(target, result);
    expect(model.name).toBe('Tri');
    const { assets } = (await target.listAssets()).manifest;
    expect(assets.filter((asset) => asset.kind === 'model')).toHaveLength(1);
    expect(await readFile(join(target.path, model.path), 'utf8')).toContain('Tri.bin');
  });

  it('is of its own format when it is dropped in the folder: an OBJ, not an FBX', async () => {
    const target = await project();
    await mkdir(join(target.path, ASSETS_DIR, 'models'), { recursive: true });
    await writeFile(join(target.path, ASSETS_DIR, 'models', 'rock.obj'), 'o rock\n', 'utf8');

    const { assets } = (await target.listAssets()).manifest;
    expect(assets).toMatchObject([{ settings: { kind: 'model', format: { kind: 'obj', computeNormals: true } } }]);
  });
});
