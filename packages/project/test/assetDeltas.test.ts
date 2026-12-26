import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  MATERIAL_ASSET_VERSION,
  applyAssetDelta,
  assertDefined,
  createAssetId,
  createMaterial,
  decodeAssetDelta,
  importedAssetPath,
  readAssetEntry,
  textureKind,
  unwrap,
  type AssetDelta,
  type AssetEntry,
  type AssetManifest,
  type LibraryTexts,
} from '@three-studio/core';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAssetIndex, type AssetIndex } from '../src/assets/assetIndex';
import { createDocument, readLibraryTexts, saveDocument } from '../src/assets/assetLibraries';
import { createAssetFolder, moveAsset, removeAsset, removeAssetFolder, renameAssetFolder } from '../src/assets/assetMutations';
import { applyAssetSettings } from '../src/assets/assetScan';
import { createProject, type Project } from '../src/project';
import { createScript } from '../src/scripts/template';
import { builtInRegistries, sidecarText } from './registries';
import { scanAssets } from './scan';

const registries = builtInRegistries();

/*
 * What an open project tells of its assets. A window holds what it opened with
 * and applies these: whatever they leave out, it never shows.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const materialText = (color: string): string => JSON.stringify({ version: MATERIAL_ASSET_VERSION, material: createMaterial(color) });

/** Puts a file under a project's `assets/`, with a sidecar of its own when it is given an id. */
async function put(root: string, path: string, bytes: string | Buffer = 'bytes', id?: string): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  if (id !== undefined) await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecarText(id, 'texture'), 'utf8');
  return file;
}

const nothing = { entries: [], removed: [], folders: null, refused: null, documents: {}, reloaded: [] };

describe('what each call on a project tells', () => {
  /** A project with one image in it, looked at once, and what it tells from then on. */
  async function told(): Promise<{ project: Project; brick: AssetEntry; deltas: AssetDelta[]; folders: readonly string[] }> {
    const deltas: AssetDelta[] = [];
    const project = await createProject(
      { registries, playerRoots: [], onAssetsChanged: (delta) => deltas.push(delta) },
      'Told',
      await mkdtemp(join(tmpdir(), 'studio-deltas-')),
    );
    await put(project.path, 'textures/brick.png');
    const { assets, folders } = (await project.listAssets()).manifest;
    // The first look is what a window asks for whole: it is told of nothing.
    expect(deltas).toEqual([]);
    return { project, brick: assertDefined(assets[0], 'the image'), deltas, folders };
  }

  it('is one delta each, whole, numbered from the first look on', async () => {
    const { project, brick, deltas, folders } = await told();
    const inWalls = { ...brick, path: 'assets/walls/brick.png', folder: 'walls' };

    await project.moveAsset(brick.path, 'walls');
    const left = [...folders.filter((folder) => folder !== 'textures'), 'walls'].sort();
    expect(deltas.pop()).toEqual({ ...nothing, number: 2, entries: [inWalls], folders: left });

    await project.createAssetFolder('later');
    expect(deltas.pop()).toEqual({ ...nothing, number: 3, folders: [...left, 'later'].sort() });
    await project.removeAssetFolder('later');
    expect(deltas.pop()).toEqual({ ...nothing, number: 4, folders: left });

    const applied = { ...inWalls, settings: { ...textureKind.create(), anisotropy: 8 } };
    expect(await project.setAssetSettings(inWalls.path, applied.settings)).toBe(5);
    expect(deltas.pop()).toEqual({ ...nothing, number: 5, entries: [applied], reloaded: [brick.id] });

    await project.renameAssetFolder('walls', 'floors');
    expect(deltas.pop()).toMatchObject({ number: 6, entries: [{ ...applied, path: 'assets/floors/brick.png', folder: 'floors' }], reloaded: [] });

    await project.removeAsset('assets/floors/brick.png');
    expect(deltas.pop()).toMatchObject({ number: 7, entries: [], removed: [brick.id] });
    expect(deltas).toEqual([]);
  });

  it('carries the text of a document created or saved, which is no asset to load again', async () => {
    const { project, deltas } = await told();
    const id = createAssetId();
    await project.createDocument('material', 'Brick', materialText('#00ff00'), id);
    const created = assertDefined(deltas.pop(), 'what the creation told');
    expect(created).toMatchObject({ number: 2, entries: [{ id, path: 'assets/materials/Brick.material.json' }], reloaded: [] });
    expect(created.documents['material']?.[id]).toContain('#00ff00');

    await project.saveDocument('material', 'assets/materials/Brick.material.json', materialText('#ff0000'));
    const saved = assertDefined(deltas.pop(), 'what the save told');
    expect(saved).toMatchObject({ number: 3, entries: [{ id }], folders: null, reloaded: [] });
    expect(saved.documents['material']?.[id]).toContain('#ff0000');

    // Moved, it is the same document.
    await project.moveAsset('assets/materials/Brick.material.json', 'props');
    expect(deltas.pop()).toMatchObject({ number: 4, entries: [{ id, folder: 'props' }], documents: {} });
    expect(deltas).toEqual([]);
  });

  it('lists an import and a new script once each', async () => {
    const { project, deltas } = await told();
    const source = join(await mkdtemp(join(tmpdir(), 'studio-deltas-in-')), 'sky.png');
    await writeFile(source, 'pixels', 'utf8');
    const { sessionId, files } = await project.openImport([source], 'textures');
    const file = assertDefined(files[0], 'the staged file');
    const settings = assertDefined(file.settings, 'its settings');
    expect(deltas).toEqual([]);

    const result = await project.commitImport(sessionId, [{ fileId: file.id, folder: 'textures', fileName: 'sky.png', settings }]);
    expect(result).toMatchObject({ number: 2, imported: [expect.any(String)] });
    expect(deltas.pop()).toMatchObject({ ...nothing, number: 2, entries: [{ id: result.imported[0], path: 'assets/textures/sky.png' }] });

    const path = await createScript(project, 'Player', '');
    expect(path).toBe('assets/scripts/Player.ts');
    expect(deltas.pop()).toMatchObject({ number: 3, entries: [{ kind: 'script', path }], reloaded: [] });
    expect(await createScript(project, 'Player', 'hero')).toBe('assets/hero/Player.ts');
    expect(deltas.pop()).toMatchObject({ number: 4, entries: [{ kind: 'script', path: 'assets/hero/Player.ts' }] });
    expect(deltas).toEqual([]);
  });

  /*
   * What a feature's handler writes in `assets/` — a note, a map's tiles — goes
   * through the queue of everything else that does: a look taken between a file
   * and its sidecar would take the one for an orphan.
   */
  it('says what a feature wrote, in one delta, in its turn behind the change before it', async () => {
    const { project, brick, deltas } = await told();
    const order: string[] = [];
    const move = project.moveAsset(brick.path, 'props').then(() => order.push('moved'));
    const wrote = project.writeAssets(async () => {
      // The move before it is over on disk: this reads what it left.
      order.push(await readFile(join(project.path, ASSETS_DIR, 'props/brick.png')).then(() => 'after the move', () => 'before the move'));
      await put(project.path, 'textures/a.png', 'a');
      await put(project.path, 'textures/b.png', 'b');
      return 2;
    });

    expect(await wrote).toBe(2);
    await move;
    expect(order).toContain('after the move');
    expect(deltas).toHaveLength(2);
    expect(deltas[1]).toMatchObject({ entries: [{ path: 'assets/textures/a.png' }, { path: 'assets/textures/b.png' }] });
  });

  it('says what a feature wrote before it failed, then hands its error on', async () => {
    const { project, deltas } = await told();
    const failed = project.writeAssets(async () => {
      await put(project.path, 'textures/half.png', 'half');
      throw new Error('the network went');
    });

    await expect(failed).rejects.toThrow('the network went');
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({ entries: [{ path: 'assets/textures/half.png' }] });
  });

  it('is nothing when nothing changed', async () => {
    const { project, brick, deltas } = await told();
    await project.moveAsset(brick.path, 'textures');
    await project.assetsOf('texture');
    await expect(project.moveAsset('assets/textures/gone.png', 'props')).rejects.toThrow();
    expect(deltas.filter((delta) => delta.entries.length > 0 || delta.removed.length > 0)).toEqual([]);
  });
});

/** A folder's index, what it told, and a window that opened on it: its manifest and its documents, moved by the deltas alone. */
async function watched(root: string): Promise<{
  index: AssetIndex;
  deltas: AssetDelta[];
  shown: () => { manifest: AssetManifest; documents: LibraryTexts; number: number };
}> {
  const deltas: AssetDelta[] = [];
  const index = createAssetIndex({ registries, projectPath: root, onChanged: (delta) => deltas.push(delta) });
  const opened = await index.snapshot();
  return {
    index,
    deltas,
    shown: () => {
      let { manifest, number } = opened;
      const documents = new Map(Object.entries(opened.documents).flatMap(([, texts]) => Object.entries(texts)));
      for (const sent of deltas) {
        // As it crosses: JSON, decoded in the preload, settings read in the window.
        const json = unwrap(decodeAssetDelta(JSON.parse(JSON.stringify(sent))), 'a delta');
        const entries = json.entries.map((entry) => unwrap(readAssetEntry(registries, entry), entry.path));
        expect(json.number).toBe(number + 1);
        number = json.number;
        manifest = applyAssetDelta(manifest, { ...json, entries });
        for (const id of json.removed) documents.delete(id);
        for (const texts of Object.values(json.documents)) for (const [id, text] of Object.entries(texts)) documents.set(id, text);
      }
      return { manifest, number, documents: { all: Object.fromEntries(documents) } };
    },
  };
}

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-deltas-'));
  await mkdir(join(root, ASSETS_DIR), { recursive: true });
  return root;
}

const byPath = (a: AssetEntry, b: AssetEntry): number => (a.path < b.path ? -1 : 1);
const sorted = (manifest: AssetManifest): AssetManifest => ({ ...manifest, assets: [...manifest.assets].sort(byPath) });

describe('the deltas, applied one by one', () => {
  it('lead to what a project opened on the folder finds, after fifty operations drawn at random', async () => {
    const root = await folder();
    const { index, shown } = await watched(root);
    // Seeded: a failure is the same one at each run.
    let seed = 20_261_222;
    const draw = (below: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * below);
    };
    const pick = <T>(from: readonly T[]): T | undefined => from[draw(from.length)];
    let made = 0;
    const fresh = (): string => `n${(made += 1)}`;

    for (let step = 0; step < 50; step += 1) {
      const { assets, folders } = (await index.snapshot()).manifest;
      const asset = pick(assets);
      const texture = pick(assets.filter((one) => one.kind === 'texture'));
      const material = pick(assets.filter((one) => one.kind === 'material'));
      const within = pick(folders);
      const operations: (() => Promise<unknown>)[] = [
        async () => {
          await put(root, `${within ?? 'textures'}/${fresh()}.png`);
          await index.rescan();
        },
        () => index.change(() => createDocument(registries, root, 'material', fresh(), materialText('#00ff00'), createAssetId())),
        async () => material && index.change(() => saveDocument(registries, root, 'material', material.path, materialText(`#0000${10 + draw(80)}`))),
        async () => asset && index.change(() => moveAsset(registries, root, asset.path, within ?? fresh())),
        async () => within && index.change(() => renameAssetFolder(root, within, fresh())),
        () => index.change(() => createAssetFolder(root, `${within ?? 'props'}/${fresh()}`)),
        async () => within && index.change(() => removeAssetFolder(root, within)).catch(() => undefined),
        async () => asset && draw(3) === 0 && index.change(() => removeAsset(registries, root, asset.path)),
        async () =>
          texture && index.change(() => applyAssetSettings(registries, root, texture.path, { ...textureKind.create(), anisotropy: 1 + draw(16) })),
        async () => {
          if (material) await writeFile(join(root, material.path), materialText(`#${10 + draw(80)}0000`), 'utf8');
          await index.rescan();
        },
        async () => {
          if (asset && draw(3) === 0) await rm(join(root, asset.path));
          await index.rescan();
        },
      ];
      await assertDefined(pick(operations), 'an operation')();
    }

    const { manifest, documents, number } = shown();
    const found = await scanAssets(registries, root);
    expect(found.assets.length).toBeGreaterThan(5);
    expect(number).toBeGreaterThan(20);
    expect(manifest).toEqual((await index.snapshot()).manifest);
    expect(sorted(manifest)).toEqual(sorted(found));
    expect(documents['all']).toEqual((await readLibraryTexts(registries, root, found.assets))['material']);
  }, 30_000);

  it('tell an asset with its copy, never before it', async () => {
    const root = await folder();
    const { index, deltas } = await watched(root);
    const big = await sharp({ create: { width: 8192, height: 64, channels: 3, background: '#c87828' } }).png().toBuffer();
    await put(root, 'textures/sky.png', big);

    await index.settled();
    expect(deltas.flatMap((delta) => delta.entries).map(({ id, hash, importedPath }) => importedPath === importedAssetPath(id, hash, '2048', '.png'))).toEqual([true]);
    expect(deltas.at(-1)?.reloaded).toEqual([]);
  });

  it('go on past a listener that throws, whose change was written all the same', async () => {
    const root = await folder();
    await put(root, 'textures/a.png');
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const index = createAssetIndex({
      registries,
      projectPath: root,
      onChanged: () => {
        throw new Error('no window');
      },
    });
    await index.snapshot();

    expect(await index.change(() => moveAsset(registries, root, 'assets/textures/a.png', 'props'))).toBe(2);
    expect((await index.snapshot()).manifest.assets.map((asset) => asset.path)).toEqual(['assets/props/a.png']);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});

describe('two files with one id', () => {
  const refusals = ({ refused }: Pick<AssetManifest, 'refused'>): string[] =>
    refused.map(({ path, diagnostics }) => `${path}: ${diagnostics.map((fault) => `${fault.path.join('.')} ${fault.message}`).join('; ')}`);

  it('are the one held and a refused sidecar, when a folder is copied beside itself', async () => {
    const root = await folder();
    // Walked after its copy: held is what decides.
    await put(root, 'walls/brick.png', 'bytes', 'tex-brick');
    const { index, deltas } = await watched(root);

    await cp(join(root, ASSETS_DIR, 'walls'), join(root, ASSETS_DIR, 'a copy'), { recursive: true });
    const { manifest } = await index.rescan();

    expect(manifest.assets.map((asset) => asset.path)).toEqual(['assets/walls/brick.png']);
    expect(refusals(manifest)).toEqual([
      'assets/a copy/brick.png.meta.json: id the id of assets/walls/brick.png already: delete this sidecar for a copy to be an asset of its own',
    ]);
    expect(deltas).toMatchObject([{ number: 2, entries: [], removed: [], folders: ['a copy', 'walls'], refused: manifest.refused, reloaded: [] }]);

    // Looked at again, nothing has changed; the first deleted, the copy is a move.
    await index.rescan();
    expect(deltas).toHaveLength(1);
    await rm(join(root, ASSETS_DIR, 'walls'), { recursive: true });
    expect((await index.rescan()).manifest).toMatchObject({ assets: [{ id: 'tex-brick', path: 'assets/a copy/brick.png' }], refused: [] });
    expect(deltas[1]).toMatchObject({ number: 3, removed: [], refused: [] });
  });

  it('are the first walked and a refused sidecar, when a project opens on them', async () => {
    const root = await folder();
    await put(root, 'one/brick.png', 'bytes', 'tex-brick');
    await put(root, 'two/brick.png', 'bytes', 'tex-brick');

    const found = await scanAssets(registries, root);
    expect(found.assets.map((asset) => asset.path)).toEqual(['assets/one/brick.png']);
    expect(refusals(found)).toEqual([expect.stringContaining('assets/two/brick.png.meta.json: id the id of assets/one/brick.png already')]);
  });
});
