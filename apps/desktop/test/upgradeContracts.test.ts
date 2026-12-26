import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import {
  ASSETS_DIR,
  ASSET_META_SUFFIX,
  ASSET_META_VERSION,
  CACHE_DIR,
  SCRIPT_API_VERSION,
  activateCore,
  assertDefined,
  modelKind,
  textureKind,
  type AssetEntry,
} from '@three-studio/core';
import {
  Behaviour,
  activateRuntime,
  createRuntimeRegistries,
  scriptTypings,
} from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { applyAssetSettings, readAssetMeta } from '../../../packages/project/src/assets/assetScan';
import { writeScriptTsconfig, writeScriptTypings } from '../../../packages/project/src/scripts/config';
import { buildScripts, scanAssets } from '../../../packages/project/test/scan';
import { loadedInPage } from '../../../packages/runtime/test/scriptPage';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();

/*
 * The contracts that are not files in a project but still cross a version
 * boundary: what the editor writes into someone's working directory, and what
 * a compiled script bundle expects to find running.
 */

describe('script typings and tsconfig', () => {
  it('writes its own config under .studio and a project file that extends it', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    await writeScriptTsconfig(project);

    const studio = JSON.parse(
      await readFile(join(project, CACHE_DIR, 'tsconfig.json'), 'utf8'),
    ) as { include: string[] };
    // One level down, so the patterns have to climb back out.
    expect(studio.include.every((pattern) => pattern.startsWith('../'))).toBe(true);

    const projectConfig = JSON.parse(await readFile(join(project, 'tsconfig.json'), 'utf8')) as {
      extends: string;
    };
    expect(projectConfig.extends).toBe('./.studio/tsconfig.json');
  });

  it('never overwrites a tsconfig the author has edited', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    await mkdir(join(project, CACHE_DIR), { recursive: true });
    const mine = JSON.stringify(
      { extends: './.studio/tsconfig.json', compilerOptions: { strict: false } },
      null,
      2,
    );
    await writeFile(join(project, 'tsconfig.json'), mine, 'utf8');

    // Opening a project writes the config again, which is where this used to
    // take the customisation with it.
    await writeScriptTsconfig(project);
    await writeScriptTsconfig(project);

    expect(await readFile(join(project, 'tsconfig.json'), 'utf8')).toBe(mine);
  });

  it('writes its own again when it differs, and leaves it when it does not: every build asks', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-tsconfig-'));
    const studio = join(project, CACHE_DIR, 'tsconfig.json');
    await writeScriptTsconfig(project);
    const written = await readFile(studio, 'utf8');

    await utimes(studio, 1, 1);
    await writeScriptTsconfig(project);
    expect((await stat(studio)).mtimeMs).toBe(1000);

    await writeFile(studio, '{ "compilerOptions": { "target": "ES5" } }', 'utf8');
    await writeScriptTsconfig(project);
    expect(await readFile(studio, 'utf8')).toBe(written);
  });

  it('bakes the API version into the shim so a stale bundle says so', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-shim-'));
    await mkdir(join(project, ASSETS_DIR, 'scripts'), { recursive: true });
    await writeFile(
      join(project, ASSETS_DIR, 'scripts', 'Door.ts'),
      `import { Behaviour } from '@three-studio/runtime';\nexport default class Door extends Behaviour {}\n`,
      'utf8',
    );
    const { code, errors } = await buildScripts(registries, project);
    expect(errors).toEqual([]);
    // On a page of the version before. The shim is compiled into the bundle at
    // build time; its check is what turns "a method vanished" into a sentence
    // instead of a TypeError deep in someone's behaviour — a project's scripts
    // compiled against version 4 met a page of version 5 this way.
    const api = { version: SCRIPT_API_VERSION - 1, Behaviour, bundle: undefined };
    Reflect.set(globalThis, '__STUDIO_SCRIPT_API__', api);
    try {
      runInThisContext(code);
      await expect(api.bundle).rejects.toThrow(
        `These scripts were compiled against version ${SCRIPT_API_VERSION} of the studio API, but version ${SCRIPT_API_VERSION - 1} is running. Rebuild the project's scripts.`,
      );
    } finally {
      Reflect.deleteProperty(globalThis, '__STUDIO_SCRIPT_API__');
    }

    // And on this one's.
    expect([...(await loadedInPage(code)).classes.values()].map((type) => type.name)).toEqual(['Door']);
  });

  it('writes the typings it is handed whole, beside the config', async () => {
    const project = await mkdtemp(join(tmpdir(), 'studio-typings-'));
    const runtime = createRuntimeRegistries();
    activateCore(runtime);
    activateRuntime(runtime);

    await writeScriptTypings(project, scriptTypings(runtime));

    const typings = await readFile(join(project, CACHE_DIR, 'studio-runtime.d.ts'), 'utf8');
    expect(typings).toBe(scriptTypings(runtime));
    expect(typings).toContain("declare module '@three-studio/runtime'");
  });
});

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
