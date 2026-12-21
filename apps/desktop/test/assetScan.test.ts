import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASSETS_DIR, ASSET_META_SUFFIX, ASSET_META_VERSION, textureKind } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { scanAssets } from '../src/main/assetScan';
import { builtInRegistries, sidecarText } from './registries';

const registries = builtInRegistries();

/*
 * The scan reads every sidecar strictly and writes none it cannot read: one
 * refused is named with why, its asset left out, and both files stay as they
 * were found; a kind no part of this build registers is not this build's to
 * judge, so its files stay too. Only a sidecar whose file is gone goes.
 */

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-scan-'));
  await mkdir(join(root, ASSETS_DIR, 'textures'), { recursive: true });
  return root;
}

/** Puts a file and, when given, its sidecar's text. */
async function put(root: string, path: string, sidecar?: string): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await writeFile(file, 'bytes', 'utf8');
  if (sidecar !== undefined) await writeFile(`${file}${ASSET_META_SUFFIX}`, sidecar, 'utf8');
  return file;
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

const texture = (settings: Readonly<Record<string, unknown>> = {}): string => sidecarText('tex-brick', 'texture', settings);

describe('a sidecar this build refuses', () => {
  it('is named with why, its asset left out, and the files left as found scan after scan', async () => {
    const cases = [
      { sidecar: JSON.stringify({ ...JSON.parse(texture()), version: 3 }), faults: ['version'] },
      { sidecar: JSON.stringify({ ...JSON.parse(texture()), kindVersion: textureKind.version + 1 }), faults: ['kindVersion'] },
      { sidecar: texture({ anisotropy: 'lots' }), faults: ['settings.anisotropy'] },
      { sidecar: '{ "version": ', faults: [''] },
    ];
    for (const { sidecar, faults } of cases) {
      const root = await project();
      const file = await put(root, 'textures/brick.png', sidecar);

      for (let scan = 0; scan < 2; scan += 1) {
        const manifest = await scanAssets(registries, root);
        expect(manifest.assets).toEqual([]);
        expect(manifest.refused.map((refused) => refused.path)).toEqual(['assets/textures/brick.png.meta.json']);
        expect(manifest.refused[0]?.diagnostics.map((fault) => fault.path.join('.'))).toEqual(faults);
      }
      expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(sidecar);
      expect(await readFile(file, 'utf8')).toBe('bytes');
    }
  });

  it('says what it found and what this build reads', async () => {
    const root = await project();
    await put(root, 'textures/brick.png', JSON.stringify({ ...JSON.parse(texture()), version: 3 }));
    const [refused] = (await scanAssets(registries, root)).refused;
    expect(refused?.diagnostics[0]?.message).toContain(String(ASSET_META_VERSION));
  });
});

describe('a kind no part of this build registers', () => {
  const note = JSON.stringify({
    version: ASSET_META_VERSION,
    id: 'note-1',
    kind: 'probe.note',
    kindVersion: 1,
    importedAt: 1,
    hash: 'h',
    settings: { kind: 'probe.note', level: 3 },
  });

  it('keeps a file no importer claims and its sidecar byte for byte, unlisted', async () => {
    const root = await project();
    const file = await put(root, 'hello.probe-note.json', note);

    for (let scan = 0; scan < 2; scan += 1) {
      const manifest = await scanAssets(registries, root);
      expect(manifest.assets).toEqual([]);
      expect(manifest.refused).toEqual([]);
    }
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(note);
    expect(await readFile(file, 'utf8')).toBe('bytes');
  });

  it('keeps a sidecar naming it beside a file a kernel importer claims', async () => {
    const root = await project();
    const file = await put(root, 'textures/note.png', note);

    const manifest = await scanAssets(registries, root);
    expect(manifest.assets).toEqual([]);
    expect(manifest.refused).toEqual([]);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(note);
  });
});

describe('what the scan still writes and deletes', () => {
  it('deletes a sidecar whose file is gone', async () => {
    const root = await project();
    const file = await put(root, 'textures/brick.png', texture());
    await rm(file);

    expect((await scanAssets(registries, root)).assets).toEqual([]);
    expect(await exists(`${file}${ASSET_META_SUFFIX}`)).toBe(false);
  });

  it('adopts a new file, writing its sidecar once', async () => {
    const root = await project();
    const file = await put(root, 'textures/brick.png');

    const [first] = (await scanAssets(registries, root)).assets;
    expect(first).toMatchObject({ kind: 'texture', path: 'assets/textures/brick.png', settings: { kind: 'texture' } });
    const written = await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8');
    expect((await scanAssets(registries, root)).assets[0]?.id).toBe(first?.id);
    expect(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8')).toBe(written);
  });
});
