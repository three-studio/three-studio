import {
  PREFAB_FORMAT_VERSION,
  PROJECT_FORMAT_VERSION,
  SCENE_FORMAT_VERSION,
  createEmptyScene,
  createMeshEntity,
  defaultSettings,
  emptyManifest,
  fixedId,
  formatDiagnostics,
  jsonOf,
  prefabJsonOf,
  serializeScene,
  versionRefusal,
  type AssetEntry,
  type AssetId,
  type OpenProject,
  type RefusedFile,
  prefabKind,
  materialKind,
  createMaterial,
} from '@three-studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefabWith } from '../../core/test/fixtures';
import { reportRefusals } from '../src/state/refusalReport';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';
import { createNotificationsService } from '../src/services/notifications';

const registries = builtInRegistries();

/*
 * What a project holds that this build cannot read is said when it opens. A
 * project file or the scene being opened stops the window, which says why on
 * its page; any other file — a scene the menu cannot list, a prefab the library
 * leaves out — is named in the Console, one entry per file with every fault,
 * and counted in one warning, since a toast is never the only way to read it.
 */

const BOSS: RefusedFile = {
  path: 'scenes/Boss.scene.json',
  diagnostics: [{ code: 'field.invalid', message: 'is not JSON (Unexpected end of input)', path: [] }],
};
const CRATE: RefusedFile = {
  path: 'assets/prefabs/Crate.prefab.json',
  diagnostics: [{ code: 'field.unexpected', message: 'is no field this build reads', path: ['id'] }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the files a project holds that this build refuses', () => {
  it('are each written to the Console, every fault with it, and counted in one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const notifications = createNotificationsService();
    reportRefusals(notifications, [BOSS, CRATE]);

    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      formatDiagnostics(BOSS.path, BOSS.diagnostics),
      formatDiagnostics(CRATE.path, CRATE.diagnostics),
    ]);
    const toasts = notifications.store.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ kind: 'warning', title: '2 files could not be read' });
    expect(toasts[0]?.description).toContain(BOSS.path);
    expect(toasts[0]?.description).toContain(CRATE.path);
  });

  it('say nothing when there are none', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const notifications = createNotificationsService();
    reportRefusals(notifications, []);

    expect(warn).not.toHaveBeenCalled();
    expect(notifications.store.getState().toasts).toEqual([]);
  });
});

/** A project opened on the scene `sceneJson`, as the main process answers. */
function opened(sceneJson: string): OpenProject {
  const sceneId = fixedId('scene', 'main');
  return {
    summary: { name: 'Refusals', path: '/projects/refusals', lastOpenedAt: 1 },
    project: {
      version: PROJECT_FORMAT_VERSION,
      name: 'Refusals',
      engineVersion: '0.6.0',
      startScene: sceneId,
      settings: {},
    },
    scenes: [{ id: sceneId, name: 'main', path: 'scenes/main.scene.json', shadowedBy: null }],
    refusedScenes: [],
    sceneId,
    scenePath: 'scenes/main.scene.json',
    sceneJson,
  };
}

describe('a scene this build refuses, opened', () => {
  it('puts the window on its page, naming the file and every fault, and opens nothing', () => {
    const { project } = testServices({ registries });
    const older = JSON.stringify({ ...JSON.parse(serializeScene(registries, createEmptyScene())), version: SCENE_FORMAT_VERSION - 1 });

    project.adopt(opened(older));

    expect(project.store.getState().error).toBe(
      formatDiagnostics('scenes/main.scene.json', versionRefusal(SCENE_FORMAT_VERSION - 1, SCENE_FORMAT_VERSION).diagnostics),
    );
    expect(project.store.getState().summary).toBeNull();
  });
});

/** A prefab asset entry, as the main process's scan lists one. */
function prefabAsset(id: AssetId, path: string): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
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

describe('a prefab this build refuses', () => {
  it('is left out of the library, and its file and faults are kept to be reported', async () => {
    const TREE = fixedId('asset', 'tree');
    const OLD = fixedId('asset', 'old');
    const trunk = createMeshEntity('cylinder');
    const tree = jsonOf(prefabJsonOf(registries, { ...prefabWith('Tree', [trunk], trunk.entity.id), id: TREE }));
    const old = JSON.stringify({ ...JSON.parse(tree), version: PREFAB_FORMAT_VERSION - 1 });
    const host = testHost({
      'assets:list': {
        ...emptyManifest(),
        assets: [prefabAsset(TREE, 'assets/prefabs/Tree.prefab.json'), prefabAsset(OLD, 'assets/prefabs/Old.prefab.json')],
      },
      'assets:readLibraries': { prefab: { [TREE]: tree, [OLD]: old } },
    });
    const { assets } = testServices({ registries, host: host.bridge });

    await assets.refresh();

    expect([...assets.library(prefabKind).documents.keys()]).toEqual([TREE]);
    expect(assets.library(prefabKind).refused).toEqual(
      new Map([
        [
          OLD,
          {
            path: 'assets/prefabs/Old.prefab.json',
            diagnostics: versionRefusal(PREFAB_FORMAT_VERSION - 1, PREFAB_FORMAT_VERSION).diagnostics,
          },
        ],
      ]),
    );
  });
});

describe('a material file this build refuses', () => {
  it('is named when the project opens, as a refused prefab is, and what links it plays its own values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const FUTURE = fixedId('asset', 'future');
    const path = 'assets/materials/Future.material.json';
    const host = testHost({
      'assets:list': {
        ...emptyManifest(),
        assets: [{ ...prefabAsset(FUTURE, path), kind: 'material', settings: defaultSettings(registries, 'material', path) }],
      },
      'assets:readLibraries': { material: { [FUTURE]: JSON.stringify({ version: 99, material: createMaterial() }) } },
    });
    const { project, assets, notifications } = testServices({ registries, host: host.bridge });

    project.adopt(opened(serializeScene(registries, createEmptyScene())));

    await vi.waitFor(() => expect(notifications.store.getState().toasts.filter((toast) => toast.kind === 'warning')).toHaveLength(1));
    expect(assets.library(materialKind).documents.size).toBe(0);
    expect(assets.values('material', FUTURE)).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(path));
  });
});

describe('a sidecar this build refuses', () => {
  const SIDECAR: RefusedFile = {
    path: 'assets/textures/brick.png.meta.json',
    diagnostics: [{ code: 'field.invalid', message: 'expected a finite number, found "lots"', path: ['settings', 'anisotropy'] }],
  };

  it('is named when the project opens, beside the other files this build refuses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const host = testHost({
      'assets:list': { ...emptyManifest(), refused: [SIDECAR] },
      'assets:readLibraries': {},
    });
    const { project, notifications } = testServices({ registries, host: host.bridge });

    project.adopt(opened(serializeScene(registries, createEmptyScene())));

    await vi.waitFor(() => expect(notifications.store.getState().toasts.filter((toast) => toast.kind === 'warning')).toHaveLength(1));
    expect(warn).toHaveBeenCalledWith(formatDiagnostics(SIDECAR.path, SIDECAR.diagnostics));
    expect(notifications.store.getState().toasts.find((toast) => toast.kind === 'warning')?.description).toContain(SIDECAR.path);
  });
});
