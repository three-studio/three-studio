import {
  createMaterial,
  createMeshEntity,
  defaultSettings,
  findComponent,
  fixedId,
  readDocument,
  writeDocument,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type EntityId,
  type MaterialDef,
  type SceneDoc,
  prefabKind,
  assertDefined,
  unwrap,
  materialKind,
} from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../core/test/fixtures';
import { createPrefabFromEntity } from '../src/commands/prefabCommands';
import type { EditorServices } from '../src/services/services';
import type { FileWrite } from '../src/state/history';
import { builtInRegistries } from './registries';
import { assetsHost, testServices, type TestHost } from './services';

/*
 * A history entry may carry writes to files other than the document's — a
 * material, a prefab — taken back with it. As data, not callbacks: an undo
 * writes a file back only where it still holds what the step left there, so
 * that a change made since, by Prefab Mode, another window or the Project
 * panel, is never written over.
 */

const registries = builtInRegistries();

const STONE = fixedId('asset', 'stone');
const stone = createMaterial('#777777');
const rough: MaterialDef = { ...stone, roughness: 0.2 };
const glossy: MaterialDef = { ...stone, roughness: 0.9 };
const roughen: FileWrite = { kind: 'material', asset: STONE, name: 'Stone', before: stone, after: rough };

/** Every promise already settled has run its callbacks: each write asked has landed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function entryOf(id: AssetId, kind: AssetKind, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind,
    path,
    folder: path.slice('assets/'.length, path.lastIndexOf('/')),
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, kind, path),
    importedPath: null,
  };
}

/**
 * A main process holding the project's asset files in memory and answering the
 * window's reads and writes as the real one does, with one stone material.
 * `holdNextWrite` makes the next material write answer only when released: a
 * write answered late.
 */
function fakeMain() {
  const entries = new Map<AssetId, AssetEntry>([[STONE, entryOf(STONE, 'material', 'assets/materials/Stone.material.json')]]);
  /** Each library kind's files, by asset id, as their texts. */
  const files = {
    material: new Map<AssetId, string>([[STONE, writeDocument(registries, materialKind, stone)]]),
    prefab: new Map<AssetId, string>(),
  };
  /** Every material write, in the order it reached the main. */
  const materialWrites: MaterialDef[] = [];
  let held: Promise<void> | null = null;
  const idAt = (path: string): AssetId | undefined => [...entries.values()].find((entry) => entry.path === path)?.id;
  const filesOf = (kind: string) => (kind === 'material' ? files.material : files.prefab);
  const host: TestHost = assetsHost(
    () => ({
      assets: [...entries.values()],
      folders: ['materials', 'prefabs'],
      documents: { material: Object.fromEntries(files.material), prefab: Object.fromEntries(files.prefab) },
    }),
    (tell) => ({
      'assets:createDocument': (kind: string, name: string, text: string, id: AssetId) => {
        const entry = entryOf(id, 'prefab', `assets/prefabs/${name}.prefab.json`);
        entries.set(id, entry);
        filesOf(kind).set(id, text);
        return tell({ entries: [entry], documents: { [kind]: { [id]: text } } });
      },
      'assets:remove': (path: string) => {
        const id = assertDefined(idAt(path), 'the removed file');
        entries.delete(id);
        files.prefab.delete(id);
        files.material.delete(id);
        return tell({ removed: [id] });
      },
      'assets:saveDocument': async (kind: string, path: string, text: string) => {
        const id = assertDefined(idAt(path), 'the saved file');
        if (kind === 'material') {
          materialWrites.push(unwrap(readDocument(registries, materialKind, text, id), path));
          const waiting = held;
          held = null;
          if (waiting) await waiting;
        }
        filesOf(kind).set(id, text);
        return tell({ entries: [assertDefined(entries.get(id), 'the saved entry')], documents: { [kind]: { [id]: text } } });
      },
    }),
  );
  return {
    host,
    materialWrites,
    prefabs: files.prefab,
    holdNextWrite(): () => void {
      let release = () => {};
      held = new Promise((resolve) => (release = resolve));
      return release;
    },
  };
}

/** A window on `main`'s project, its assets read. */
async function windowOn(main: ReturnType<typeof fakeMain>): Promise<EditorServices> {
  const services = testServices({ registries, host: main.host.bridge });
  await services.assets.refresh();
  return services;
}

const toasts = (services: EditorServices) => services.notifications.store.getState().toasts;

/** A scene of one cube, for an edit to have something to change. */
function cubeIn(services: EditorServices): EntityId {
  const cube = createMeshEntity('box');
  services.documents.load(sceneWith([cube]));
  return cube.entity.id;
}

const nameOf = (services: EditorServices, id: EntityId) => services.documents.content().entities.get(id)?.name;

describe('an entry’s file writes', () => {
  it('are written by the step, taken back by its undo and written again by its redo, each after the one asked before it', async () => {
    const main = fakeMain();
    const services = await windowOn(main);
    const release = main.holdNextWrite();

    services.documents.recordWrites('Edit material Roughness', [roughen]);
    services.documents.undo();
    services.documents.redo();
    await settle();
    // The step's write has not answered: the undo's waits for it.
    expect(main.materialWrites).toEqual([rough]);

    release();
    await settle();
    expect(main.materialWrites).toEqual([rough, stone, rough]);
    expect(services.assets.values('material', STONE)).toEqual(rough);
    expect(toasts(services)).toEqual([]);
  });

  it('leave a file changed since as it is, saying so, and the document’s part is taken back anyway', async () => {
    const main = fakeMain();
    const services = await windowOn(main);
    const cube = cubeIn(services);
    const named = nameOf(services, cube);
    services.documents.mutate(
      'Paint',
      (draft) => {
        const entity = draft.entities.get(cube);
        if (entity) entity.name = 'Painted';
      },
      { writes: [roughen] },
    );
    await settle();

    // Changed by another hand: the Project panel, another window.
    await services.assets.saveDocument(materialKind, STONE, glossy);
    services.documents.undo();
    await settle();

    expect(main.materialWrites).toEqual([rough, glossy]);
    expect(services.assets.values('material', STONE)).toEqual(glossy);
    expect(nameOf(services, cube)).toBe(named);
    expect(services.documents.store.getState().scene.future[0]?.label).toBe('Paint');
    expect(toasts(services)).toMatchObject([
      { kind: 'warning', title: 'Left "Stone" as it is: it changed after this step' },
    ]);

    // Nor is a redo written over it: the file holds neither side.
    services.documents.redo();
    await settle();
    expect(main.materialWrites).toEqual([rough, glossy]);
    expect(nameOf(services, cube)).toBe('Painted');
  });

  it('take Create Prefab’s file back with its undo, and bring it back under the same id with its redo', async () => {
    const main = fakeMain();
    const services = await windowOn(main);
    const cube = cubeIn(services);
    vi.spyOn(services.dialogs, 'askForText').mockResolvedValue('Crate');

    await createPrefabFromEntity(registries, services, cube);
    const assetId = findComponent(services.documents.content(), cube, 'prefabInstance')?.assetId;
    expect(assetId).toBeDefined();
    expect([...main.prefabs.keys()]).toEqual([assetId]);

    services.documents.undo();
    await settle();
    expect(main.prefabs.size).toBe(0);
    expect(services.assets.library(prefabKind).documents.size).toBe(0);
    expect(findComponent(services.documents.content(), cube, 'prefabInstance')).toBeUndefined();

    services.documents.redo();
    await settle();
    expect([...main.prefabs.keys()]).toEqual([assetId]);
    expect([...services.assets.library(prefabKind).documents.keys()]).toEqual([assetId]);
    expect(findComponent(services.documents.content(), cube, 'prefabInstance')?.assetId).toBe(assetId);
    expect(toasts(services).filter((toast) => toast.kind === 'warning')).toEqual([]);
  });

  it('leave a prefab edited in Prefab Mode since its creation where it is', async () => {
    const main = fakeMain();
    const services = await windowOn(main);
    const cube = cubeIn(services);
    vi.spyOn(services.dialogs, 'askForText').mockResolvedValue('Crate');
    await createPrefabFromEntity(registries, services, cube);
    const prefab = [...services.assets.library(prefabKind).documents.values()][0];
    if (prefab === undefined) throw new Error('no prefab was created');

    services.documents.openPrefab(prefab.id);
    services.documents.mutate('Rename', (draft) => {
      const root = draft.entities.get(prefab.root);
      if (root) root.name = 'Barrel';
    });
    await services.documents.closePrefabs();
    services.documents.undo();
    await settle();

    expect([...main.prefabs.keys()]).toEqual([prefab.id]);
    expect(services.assets.library(prefabKind).documents.get(prefab.id)?.entities.get(prefab.root)?.name).toBe('Barrel');
    expect(findComponent(services.documents.content(), cube, 'prefabInstance')).toBeUndefined();
    expect(toasts(services).filter((toast) => toast.kind === 'warning')).toMatchObject([
      { title: 'Left "Crate" as it is: it changed after this step' },
    ]);
  });

  it('keep their entry from coalescing, either way', async () => {
    const services = await windowOn(fakeMain());
    const cube = cubeIn(services);
    const move = (x: number) => (draft: SceneDoc) => {
      const entity = draft.entities.get(cube);
      if (entity) entity.transform.position = [x, 0, 0];
    };

    services.documents.mutate('Drag', move(1), { coalesceKey: 'drag' });
    services.documents.mutate('Drag', move(2), { coalesceKey: 'drag' });
    expect(services.documents.store.getState().scene.past).toHaveLength(1);

    services.documents.mutate('Drag', move(3), { coalesceKey: 'drag', writes: [roughen] });
    services.documents.mutate('Drag', move(4), { coalesceKey: 'drag' });
    expect(services.documents.store.getState().scene.past.map((entry) => entry.writes.length)).toEqual([0, 1, 0]);
  });
});
