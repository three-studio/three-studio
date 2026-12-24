import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ASSETS_DIR, ASSET_META_SUFFIX, assertDefined, isRecord, type AssetDelta, type AssetEntry, type AssetKind } from '@three-studio/core';
import { hashFile } from '../src/assets/assetFiles';
import { createAssetIndex, type AssetIndex } from '../src/assets/assetIndex';
import type { BackendRegistries } from '../src/backend/registries';
import type { ProjectRegistries } from '../src/kinds/kindBackend';
import { sidecarText } from './registries';

/*
 * A project's `assets/` read as the project opened on it reads it, and its files
 * changed as anything but the editor changes them.
 */

export async function assetsFolder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-assets-'));
  await mkdir(join(root, ASSETS_DIR), { recursive: true });
  return root;
}

export interface Opened {
  readonly index: AssetIndex;
  readonly told: AssetDelta[];
  /** The asset at a path under `assets/`, as the index holds it. */
  at(path: string): Promise<AssetEntry>;
}

/** The folder as a project opened on it reads it, and what it tells after its first look. */
export async function openAssets(registries: ProjectRegistries, root: string): Promise<Opened> {
  const told: AssetDelta[] = [];
  const index = createAssetIndex({ registries, projectPath: root, onChanged: (delta) => void told.push(delta) });
  await index.snapshot();
  return {
    index,
    told,
    at: async (path) =>
      assertDefined((await index.snapshot()).manifest.assets.find((asset) => asset.path === `${ASSETS_DIR}/${path}`), path),
  };
}

/** Moves a file's time on by a second: two writes of a test may fall within one tick of the clock. */
export async function touch(file: string, from?: number): Promise<void> {
  const seconds = (from ?? (await stat(file)).mtimeMs) / 1000 + 1;
  await utimes(file, seconds, seconds);
}

/** Writes a file under `assets/`, a second after the one it replaces. */
export async function write(root: string, path: string, bytes: string | Buffer): Promise<string> {
  const file = join(root, ASSETS_DIR, path);
  await mkdir(dirname(file), { recursive: true });
  const replaced = await stat(file).catch(() => null);
  await writeFile(file, bytes);
  await touch(file, replaced?.mtimeMs);
  return file;
}

/** Writes a file and its sidecar, which says that file's hash; `using` for a kind the kernel's registries do not hold. */
export async function writeAsset(
  root: string,
  path: string,
  bytes: string | Buffer,
  id: string,
  kind: AssetKind,
  settings?: Readonly<Record<string, unknown>>,
  using?: BackendRegistries,
): Promise<string> {
  const file = await write(root, path, bytes);
  const meta = { ...JSON.parse(sidecarText(id, kind, settings, using)), hash: await hashFile(file) };
  await writeFile(`${file}${ASSET_META_SUFFIX}`, JSON.stringify(meta), 'utf8');
  return file;
}

export async function sidecarOf(file: string): Promise<Record<string, unknown>> {
  const read: unknown = JSON.parse(await readFile(`${file}${ASSET_META_SUFFIX}`, 'utf8'));
  if (!isRecord(read)) throw new Error(`${file} has no sidecar`);
  return read;
}
