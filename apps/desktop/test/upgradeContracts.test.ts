import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  assertDefined,
  modelKind,
  textureKind,
  type AssetEntry,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { applyAssetSettings, readAssetMeta } from '../../../packages/project/src/assets/assetScan';
import { scanAssets } from '../../../packages/project/test/scan';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The asset sidecar. Format 2 added a texture's `encoding`, which is the one
 * setting no file name can answer: an Ultra HDR image is a `.jpg`, and only its
 * gainmap metadata tells it from a photograph. Getting it wrong is not a broken
 * import — the file decodes perfectly, with every stop of range above white
 * gone, and the sky simply casts no light.
 */

/** A JPEG head with the segments `UltraHDRLoader` requires, and nothing else. */
function ultraHdrBytes(marker: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    Buffer.from(marker, 'latin1'),
    Buffer.alloc(64),
  ]);
}

async function scanOne(file: string, bytes: Buffer): Promise<AssetEntry> {
  const project = await mkdtemp(join(tmpdir(), 'studio-sidecar-'));
  await mkdir(join(project, ASSETS_DIR, 'textures'), { recursive: true });
  await writeFile(join(project, ASSETS_DIR, 'textures', file), bytes);
  const manifest = await scanAssets(registries, project);
  return manifest.assets[0]!;
}

describe('the asset sidecar', () => {
  it('reads Ultra HDR out of a JPEG, by both the current and the legacy marker', async () => {
    for (const marker of ['urn:iso:std:iso:ts:21496:-1', 'hdrgm:Version']) {
      const asset = await scanOne('sky.jpg', ultraHdrBytes(marker));
      expect(asset.settings).toMatchObject({ kind: 'texture', encoding: 'ultrahdr' });
    }
  });

  it('leaves an ordinary JPEG alone', async () => {
    const asset = await scanOne('photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]));
    expect(asset.settings).toMatchObject({ kind: 'texture', encoding: 'sdr' });
  });

  it('takes Radiance from the extension, which does say', async () => {
    const asset = await scanOne('sky.hdr', Buffer.from('#?RADIANCE\n', 'latin1'));
    expect(asset.settings).toMatchObject({ kind: 'texture', encoding: 'hdr' });
  });

  it('agrees with itself when three scans run at once', async () => {
    // `exportBuild` starts three: its own, plus one inside `readMaterialAssets`
    // and one inside `readPrefabAssets`. Since a scan writes sidecars as well
    // as reading them, they race — and the failure is silent. A reader catching
    // a half-written file adopts the asset under a **fresh id**, so the scene
    // that referenced it now references nothing and the export ships a level
    // with a texture missing.
    const project = await mkdtemp(join(tmpdir(), 'studio-sidecar-'));
    const textures = join(project, ASSETS_DIR, 'textures');
    await mkdir(textures, { recursive: true });
    for (let i = 0; i < 12; i++) {
      await writeFile(join(textures, `t${i}.png`), 'x', 'utf8');
    }

    const scans = await Promise.all([
      scanAssets(registries, project),
      scanAssets(registries, project),
      scanAssets(registries, project),
    ]);
    const ids = scans.map((manifest) =>
      manifest.assets.map((asset) => `${asset.name}:${asset.id}`).sort().join(','),
    );
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
  });

  /*
   * A sidecar is the asset's identity, and what a scene references is the id
   * inside it: one this build cannot read is not converted, filled nor given a
   * fresh id. The asset is left out and its sidecar as found, so the build that
   * wrote it reads it again.
   */
  it('leaves out an asset whose sidecar does not decode, and writes nothing over it', async () => {
    const current = { version: ASSET_META_VERSION, id: 'tex-brick', kind: 'texture', kindVersion: 1, importedAt: 1, hash: 'h' };
    const sidecars = [
      { ...current, id: '', settings: textureKind.create() },
      { ...current, version: 3, settings: textureKind.create() },
      { ...current, kindVersion: 2, settings: textureKind.create() },
      { ...current, settings: { ...textureKind.create(), anisotropy: 'lots' } },
      { ...current, settings: { kind: 'texture', colorSpace: 'linear' } },
    ];
    for (const sidecar of sidecars) {
      const project = await mkdtemp(join(tmpdir(), 'studio-sidecar-'));
      const textures = join(project, ASSETS_DIR, 'textures');
      await mkdir(textures, { recursive: true });
      const file = join(textures, 'brick.png');
      await writeFile(file, 'pixels', 'utf8');
      const text = JSON.stringify(sidecar);
      await writeFile(`${file}${ASSET_META_SUFFIX}`, text, 'utf8');

      expect(await readAssetMeta(registries, file)).toBeNull();
      expect((await scanAssets(registries, project)).assets).toEqual([]);
      expect((await scanAssets(registries, project)).assets).toEqual([]);
      expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(text);
    }
  });

  it('refuses settings the renderer made up rather than writing them', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-sidecar-'));
    const textures = join(project, ASSETS_DIR, 'textures');
    await mkdir(textures, { recursive: true });
    const file = join(textures, 'brick.png');
    await writeFile(file, 'pixels', 'utf8');
    const path = assertDefined((await scanAssets(registries, project)).assets[0], 'the scanned texture').path;
    const before = await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8');

    // What arrives over IPC is whatever the renderer sent. The kind is the
    // sidecar's and not the payload's — a `.png` filed as a model would be built
    // as a mesh on the next load —, and a field its kind refuses is named.
    await expect(applyAssetSettings(registries, project, path, { ...modelKind.create(), evil: 'rm -rf' })).rejects.toThrow(
      /settings\.kind: expected "texture", found "model"/,
    );
    await expect(applyAssetSettings(registries, project, path, { ...textureKind.create(), anisotropy: 'lots' })).rejects.toThrow(
      /settings\.anisotropy/,
    );
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(before);

    await applyAssetSettings(registries, project, path, { ...textureKind.create(), anisotropy: 8 });
    expect(assertDefined((await scanAssets(registries, project)).assets[0], 'the texture').settings).toMatchObject({ anisotropy: 8 });
  });

  it('gives an OBJ its own format rather than the FBX one', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-sidecar-'));
    const models = join(project, ASSETS_DIR, 'models');
    await mkdir(models, { recursive: true });
    await writeFile(join(models, 'rock.obj'), 'o rock\n', 'utf8');

    const asset = (await scanAssets(registries, project)).assets[0]!;
    expect(asset.settings).toMatchObject({ kind: 'model', format: { kind: 'obj', computeNormals: true } });
  });
});
