import {
  createEmptyScene,
  createMeshEntity,
  decodeScene,
  defaultSettings,
  emptyManifest,
  fixedId,
  unwrap,
  type AssetEntry,
  type AssetId,
  type EntityId,
  prefabKind,
} from '@three-studio/core';
import { describe, expect, it, vi } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import { addEntity, renameEntity } from '../src/commands/sceneCommands';
import { activeDocument, selectSceneUnsaved, selectWindowUnsaved } from '../src/services/documents';
import type { EditorServices } from '../src/services/services';
import { builtInRegistries } from './registries';
import { seed, testHost, testServices, seedDocuments } from './services';

/*
 * Save writes every open document and stays where the person is. It used to
 * leave Prefab Mode first, so Cmd+S in a prefab dropped the person back into
 * the scene, the prefab they were editing closed behind them.
 */

const registries = builtInRegistries();

const MAIN = fixedId('scene', 'main');
const CRATE = fixedId('asset', 'crate');
const BARREL = fixedId('asset', 'barrel');

function prefabEntry(id: AssetId, name: string): AssetEntry {
  const path = `assets/prefabs/${name}.prefab.json`;
  return {
    id,
    name,
    kind: 'prefab',
    path,
    folder: 'prefabs',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings: defaultSettings(registries, 'prefab', path),
    importedPath: null,
  };
}

function named(name: string) {
  const template = createMeshEntity('box');
  template.entity.name = name;
  return template;
}

/**
 * A window on a scene of its own with two prefabs in its project, and a host
 * that takes their saves. `holdSceneWrite` makes the next scene write answer
 * only when released.
 */
function windowOnMain() {
  let held: Promise<void> | null = null;
  const host = testHost({
    'project:saveScene': async () => {
      const waiting = held;
      held = null;
      if (waiting) await waiting;
    },
    'assets:saveDocument': undefined,
  });
  const services = testServices({ registries, host: host.bridge });
  const crate = named('Crate');
  const barrel = named('Barrel');
  seed(services.assets.store, { manifest: { ...emptyManifest(), assets: [prefabEntry(CRATE, 'Crate'), prefabEntry(BARREL, 'Barrel')] } });
  seedDocuments(
    services.assets,
    prefabKind,
    new Map([
      [CRATE, { ...prefabWith('Crate', [crate], crate.entity.id), id: CRATE }],
      [BARREL, { ...prefabWith('Barrel', [barrel], barrel.entity.id), id: BARREL }],
    ]),
  );
  seed(services.project.store, {
    summary: { name: 'Races', path: '/projects/Races', lastOpenedAt: 1 },
    sceneId: MAIN,
    scenePath: 'scenes/Main.scene.json',
  });
  services.documents.load({ ...createEmptyScene('Main'), id: MAIN });
  return {
    services,
    crateRoot: crate.entity.id,
    barrelRoot: barrel.entity.id,
    /** What each scene write handed the main process, in order. */
    scenesWritten: () =>
      host.invoked
        .filter(([name]) => name === 'project:saveScene')
        .map(([, [input]]) => (typeof input === 'object' && input !== null ? Reflect.get(input, 'contents') : null)),
    /** The prefabs written, by id, in order. */
    prefabsWritten: () =>
      host.invoked
        .filter(([name]) => name === 'assets:saveDocument')
        .map(([, args]) => services.assets.store.getState().manifest.assets.find((asset) => asset.path === args[1])?.id),
    holdSceneWrite(): () => void {
      let release = () => {};
      held = new Promise((resolve) => (release = resolve));
      return release;
    },
  };
}

const state = (services: EditorServices) => services.documents.store.getState();

describe('Save', () => {
  it('writes the scene and each open prefab, cleans every marker, and stays in the prefab', async () => {
    const { services, crateRoot, barrelRoot, scenesWritten, prefabsWritten } = windowOnMain();
    const wall: EntityId = addEntity(services.documents, named('Wall'));
    services.documents.openPrefab(CRATE);
    renameEntity(services.documents, registries, crateRoot, 'Edited crate');
    services.documents.openPrefab(BARREL);
    renameEntity(services.documents, registries, barrelRoot, 'Edited barrel');
    const barrel = activeDocument(state(services));

    await services.project.save();

    // Innermost first, then the scene.
    expect(prefabsWritten()).toEqual([BARREL, CRATE]);
    const [written] = scenesWritten();
    expect(typeof written).toBe('string');
    const saved = unwrap(decodeScene(registries, String(written)), 'Scene file');
    expect(saved.entities.get(wall)?.name).toBe('Wall');
    expect(services.assets.library(prefabKind).documents.get(CRATE)?.entities.get(crateRoot)?.name).toBe('Edited crate');

    expect(selectWindowUnsaved(state(services))).toBe(false);
    expect(state(services).prefabs.map(({ assetId }) => assetId)).toEqual([CRATE, BARREL]);
    expect(activeDocument(state(services)).content).toBe(barrel.content);
    expect(activeDocument(state(services)).past).toBe(barrel.past);
  });

  it('leaves an edit made while the scene’s write is awaited unsaved', async () => {
    const { services, holdSceneWrite } = windowOnMain();
    addEntity(services.documents, named('Wall'));
    const release = holdSceneWrite();

    const saving = services.project.save();
    await vi.waitFor(() => expect(services.project.store.getState().saving).toBe(true));
    addEntity(services.documents, named('Late'));
    release();
    await saving;

    expect(selectSceneUnsaved(state(services))).toBe(true);
    // The write held the document as it stood before the late edit: undoing
    // that edit brings it back to what is on disk.
    services.documents.undo();
    expect(selectSceneUnsaved(state(services))).toBe(false);
  });
});
