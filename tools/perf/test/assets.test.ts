import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyManifest } from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanAssets } from '../../../packages/project/test/scan';
import { assetTextures, repaintAssetTexture, writeAssetsProject } from '../generate/projects';
import { builtInRegistries } from '../registries';
import { decodeListTiming, ipcBytes, jsonBytes, rescanTiming } from '../scenarios/assets';

const registries = builtInRegistries();

/*
 * What crosses IPC, counted as its JSON: the project's assets as a window
 * opens, then the delta a move, a folder rename or a new material tells. Counted
 * in UTF-8 bytes, not characters — an asset may be named in any script.
 */

describe('the bytes of what crosses IPC', () => {
  it('counts a value as its JSON, in UTF-8', () => {
    const folders = ['é', 'ü'];
    expect(jsonBytes(folders)).toBe(Buffer.byteLength(JSON.stringify(folders), 'utf8'));
    expect(jsonBytes(folders)).toBe(JSON.stringify(folders).length + 2);
  });

  it('counts a manifest the same way', () => {
    expect(jsonBytes(emptyManifest())).toBe(JSON.stringify(emptyManifest()).length);
  });
});

describe('the mutations measured in Node, with the main process’s own code', () => {
  let parent = '';
  beforeAll(async () => {
    parent = await mkdtemp(join(tmpdir(), 'perf-assets-'));
  });
  afterAll(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('answers each one’s bytes and leaves the project as it found it', async () => {
    const project = await writeAssetsProject(parent, { textures: 30, folders: 3 });
    const before = await scanAssets(registries, project);
    const bytes = await ipcBytes(project, {
      asset: 'assets/textures/pack-00/tex-00.png',
      to: 'textures/pack-01',
      folder: 'textures/pack-02',
    });
    expect(bytes.list).toBe(jsonBytes({ number: 1, manifest: before, documents: {} }));
    expect(bytes.move).toBeGreaterThan(50);
    // A folder of ten moves ten files: its delta holds ten entries where a
    // move's holds one.
    expect(bytes.renameFolder).toBeGreaterThan(bytes.move * 5);
    // A material's is its entry and its text, and nothing of the thirty others.
    expect(bytes.createMaterial).toBeLessThan(bytes.list / 5);
    const after = await scanAssets(registries, project);
    expect(after.assets.map((asset) => [asset.id, asset.path]).sort()).toEqual(
      before.assets.map((asset) => [asset.id, asset.path]).sort(),
    );
  });

  it('times the decoding of the manifest the scan answers, which the decoder accepts', async () => {
    // Beside the first test's project, which is named alike.
    const folder = join(parent, 'decode');
    await mkdir(folder);
    const project = await writeAssetsProject(folder, { textures: 30, folders: 3 });
    const ms = await decodeListTiming(project);
    expect(Number.isFinite(ms)).toBe(true);
    expect(ms).toBeGreaterThan(0);
  });

  it('times a look that finds nothing changed, and refuses one that finds something', async () => {
    const folder = join(parent, 'rescan');
    await mkdir(folder);
    const recipe = { textures: 30, folders: 3 };
    const project = await writeAssetsProject(folder, recipe);
    expect(await rescanTiming(project)).toBeGreaterThan(0);

    const [texture] = assetTextures(recipe);
    if (texture === undefined) throw new Error('no texture');
    await expect(rescanTiming(project, () => repaintAssetTexture(project, texture))).rejects.toThrow('found something changed');
  });
});
