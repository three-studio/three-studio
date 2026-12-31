import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDefined, createAssetId, prefabKind, textureKind } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from '../apps/desktop/test/registries';
import { prefabWith } from '../packages/core/test/fixtures';
import { reloadedSince } from '../packages/editor/src/services/assets';
import { createAssetsService } from '../packages/editor/src/services/createAssetsService';
import * as samples from './samples/core';
import { openStudio } from './studio';

/*
 * Two windows on one project, from the store of one to the store of the other:
 * the real client, the real handlers and the real project (`openStudio`).
 *
 * What it holds: whatever one window does to the assets, the other shows, and
 * neither asks for the whole list again to see it. A window used to read every
 * asset and every library after each change of its own, and learned nothing of
 * the other's until it happened to do the same.
 */

/** Registries of their own, for the project and for each window of it: the kernel's, and the samples'. */
function registriesWithSamples() {
  const registries = builtInRegistries();
  samples.activate(registries);
  return registries;
}

/** A new project, open, and as many windows on it as are asked for, each with its assets service over its own client. */
async function studio() {
  const { path, told, openBridge } = await openStudio(registriesWithSamples());
  const openWindow = async () => {
    const { bridge, calls } = openBridge();
    const assets = createAssetsService(registriesWithSamples(), bridge);
    await assets.refresh();
    expect(assets.store.getState().error).toBeNull();
    return { assets, bridge, calls };
  };
  return { path, told, openWindow };
}

/** What a window shows of the project: every asset, folder and document. */
function shown({ assets }: Awaited<ReturnType<Awaited<ReturnType<typeof studio>>['openWindow']>>) {
  const { manifest, libraries, reloads } = assets.store.getState();
  return {
    manifest,
    documents: new Map([...libraries].map(([kind, library]) => [kind, library.documents])),
    reloads,
  };
}

describe('two windows on one project', () => {
  it('show the same assets whichever of them changed one, and list them once each', async () => {
    const { path, told, openWindow } = await studio();
    const first = await openWindow();
    const second = await openWindow();
    /** The second has heard what the first's last call told. */
    const both = async () => {
      await second.assets.reached(assertDefined(told.at(-1), 'a change told').number);
      expect(shown(second)).toEqual(shown(first));
      return shown(second);
    };

    // A file imported.
    const source = join(await mkdtemp(join(tmpdir(), 'studio-deltas-source-')), 'brick.png');
    await writeFile(source, 'pixels', 'utf8');
    const { sessionId, files } = await first.bridge.assets.openImport([source], '');
    const file = assertDefined(files[0], 'the staged file');
    const imported = await first.bridge.assets.commitImport(sessionId, [
      { fileId: file.id, folder: 'textures/walls', fileName: file.fileName, settings: assertDefined(file.settings, 'its settings') },
    ]);
    await first.assets.reached(imported.number);
    const brick = assertDefined(imported.imported[0], 'the imported id');
    expect((await both()).manifest.assets.map((asset) => [asset.id, asset.path])).toEqual([[brick, 'assets/textures/walls/brick.png']]);

    // A folder renamed.
    expect(await first.assets.renameFolder('textures/walls', 'bricks')).toBe('textures/bricks');
    const renamed = await both();
    expect(renamed.manifest.folders).toContain('textures/bricks');
    expect(second.assets.byId(brick)?.path).toBe('assets/textures/bricks/brick.png');

    // A tuning and a prefab made, then written again — from the other window.
    const slow = createAssetId();
    await first.assets.createDocument(samples.tuningKind, 'Slow', samples.tuningOf(null), slow);
    const box = samples.boxEntity();
    const crate = { ...prefabWith('Crate', [box], box.entity.id), id: createAssetId() };
    await first.assets.createDocument(prefabKind, 'Crate', crate, crate.id);
    await both();
    expect(second.assets.library(prefabKind).documents.get(crate.id)?.name).toBe('Crate');
    await second.assets.saveDocument(samples.tuningKind, slow, { ...samples.tuningOf(null), gain: 0.25 });
    await first.assets.reached(assertDefined(told.at(-1), 'the save').number);
    expect(first.assets.library(samples.tuningKind).documents.get(slow)?.gain).toBe(0.25);

    // Settings applied: both load the texture again.
    const { count } = first.assets.store.getState().reloads;
    await first.assets.setSettings(brick, { ...textureKind.create(), anisotropy: 8 });
    expect([...reloadedSince((await both()).reloads, count)]).toEqual([brick]);
    expect(second.assets.byId(brick)?.settings).toMatchObject({ anisotropy: 8 });

    // An asset removed.
    await first.assets.remove(assertDefined(first.assets.byId(slow), 'the tuning').path);
    const left = await both();
    expect(left.manifest.assets.map((asset) => asset.id).sort()).toEqual([brick, crate.id].sort());
    expect(left.documents.get('sample.tuning')?.size).toBe(0);

    for (const { assets, calls } of [first, second]) {
      expect(assets.store.getState().error).toBeNull();
      expect(calls.filter((name) => name === 'assets:list')).toHaveLength(1);
    }
    // What both show is what is on the disk.
    expect(await readFile(join(path, 'assets', 'textures', 'bricks', 'brick.png'), 'utf8')).toBe('pixels');
  });

  it('read a third opened later as they stand, whatever came before it', async () => {
    const { told, openWindow } = await studio();
    const first = await openWindow();
    await first.assets.createDocument(samples.tuningKind, 'Slow', samples.tuningOf(null), createAssetId());

    const late = await openWindow();
    expect(late.assets.store.getState().manifest).toEqual(first.assets.store.getState().manifest);

    await first.assets.createFolder('props');
    await late.assets.reached(assertDefined(told.at(-1), 'the folder').number);
    expect(shown(late)).toEqual(shown(first));
  });
});
