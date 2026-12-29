import {
  ASSET_MANIFEST_VERSION,
  assertDefined,
  createEntity,
  defaultSettings,
  findComponent,
  fixedId,
  type AssetEntry,
  type AssetId,
} from '@three-studio/core';
import { colliderType, createPhysicsMaterial, physicsMaterialKind } from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import { Box } from 'lucide-react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { placeAsset } from '../../../packages/editor/src/commands/placeEntity';
import type { ToolbarPlace } from '../../../packages/editor/src/registries';
import { selectSelection } from '../../../packages/editor/src/services/documents';
import { settingsPages } from '../../../packages/editor/src/settings/pages';
import { toolbarItems } from '../../../packages/editor/src/shell/toolbars';
import { readPlayInputs } from '../../../packages/editor/src/viewport/PlaySession';
import { assetsHost, seed, seedDocuments, testServices } from '../../../packages/editor/test/services';
import { standInForTheBrowser, takeTheBrowserBack, worldRigOn } from '../../../packages/runtime/test/worldRig';
import { newMaterial } from '../src/editor/commands';
import { windowRegistries } from './windowRegistries';

/*
 * Where physics shows in the editor besides its panes and its outlines, each as
 * it stood when physics was the kernel's: its types and its asset kind among the
 * others, its page of Project Settings, its button over the game, its material
 * among what the Project panel makes, the Collider a model's import settings
 * ask for, and its materials in Play.
 */

const registries = windowRegistries();

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

describe('physics in the editor', () => {
  it('stands where it did: its types after the camera, its kind after Materials, its page after Rendering, its buttons in their rows', () => {
    const types = registries.components.values().map(({ id, label }) => [id, label]);
    const at = types.findIndex(([id]) => id === 'rigidbody');
    const items = (place: ToolbarPlace) => toolbarItems(registries, place).map(({ id }) => id);

    expect(types.slice(at - 1, at + 4)).toEqual([
      ['camera', 'Camera'],
      ['rigidbody', 'Rigid Body'],
      ['collider', 'Collider'],
      ['joint', 'Joint'],
      ['prefabInstance', 'Prefab'],
    ]);
    expect(registries.assetKinds.values().map(({ plural }) => plural)).toEqual([
      'Models',
      'Textures',
      'Materials',
      'Physics materials',
      'Prefabs',
      'Shaders',
    ]);
    expect(settingsPages(registries).map(({ label }) => label)).toEqual([
      'Project',
      'Rendering',
      'Physics',
      'Editor',
      'Devices',
      'Shortcuts',
    ]);
    expect(items('play.view')).toEqual(['physics.debug', 'play.stats']);
    expect(items('project.create')).toEqual(['newFolder', 'physics.newMaterial']);
  });

  it('marks nothing in the view, and outlines a collider and a joint, each made anew for whoever mounts it', () => {
    const drawn = (['rigidbody', 'collider', 'joint'] as const).map((type) => registries.overlays.get(type));

    expect(drawn.map((overlay) => [overlay?.drawsGeometry, overlay?.marker, overlay?.helper?.().constructor.name])).toEqual([
      [false, null, undefined],
      [false, null, 'ColliderOutline'],
      [false, null, 'JointShape'],
    ]);
  });

  it('says what its button over the game shows, beside its label', () => {
    const [physics] = toolbarItems(registries, 'play.view');
    expect(physics?.show).toMatchObject({ icon: Box, hint: expect.stringContaining('as the physics solver holds them') });
  });

  it('makes a material in the folder the Project panel has open, and leaves it to its kind’s own at the top', async () => {
    /** The kind, the name and the folder the host was asked for, with `folder` open. */
    async function asked(folder: string): Promise<readonly unknown[]> {
      const host = assetsHost(
        () => ({ folders: ['props'] }),
        (tell) => ({ 'assets:createDocument': () => tell({}) }),
      );
      const services = testServices({ registries, host: host.bridge });
      await services.assets.refresh();
      services.assets.setFolder(folder);
      newMaterial.run(currentContext(registries, services));
      services.dialogs.submit('Ice');
      await vi.waitFor(() => expect(host.invoked).toHaveLength(2));
      const [kind, name, , , into] = host.invoked[1]?.[1] ?? [];
      return [kind, name, into];
    }

    expect(await asked('props')).toEqual(['physicsMaterial', 'Ice', 'props']);
    expect(await asked('')).toEqual(['physicsMaterial', 'Ice', '']);
  });
});

describe('a model dropped in the view', () => {
  const services = testServices({ registries });
  const CHAIR = fixedId('asset', 'chair');
  const RUINS = fixedId('asset', 'ruins');

  /** A model's entry, its import settings' *Generate colliders* ticked or not. */
  function model(id: AssetId, generateColliders: boolean): AssetEntry {
    const settings = defaultSettings(registries, 'model');
    if (settings.kind !== 'model') throw new Error('not a model’s settings');
    return {
      id,
      name: id,
      kind: 'model',
      path: `assets/${id}`,
      folder: '',
      sizeBytes: 1,
      modifiedAt: 0,
      importedAt: 0,
      hash: '',
      settings: { ...settings, generateColliders },
      importedPath: null,
    };
  }

  /** The entity a drop of the asset selected. */
  function dropped(assetId: AssetId) {
    seed(services.assets.store, {
      manifest: { version: ASSET_MANIFEST_VERSION, refused: [], assets: [model(CHAIR, false), model(RUINS, true)], folders: [] },
    });
    placeAsset(registries.assetKindViews, currentContext(registries, services), assetId, { point: [0, 0, 0] });
    return assertDefined(selectSelection(services.documents.store.getState())[0], 'the entity a drop selected');
  }

  it('comes with the Collider its import settings ask for, in one undo step', () => {
    const ruins = dropped(RUINS);

    // The one Add Component gives a model: a mesh built from its triangles.
    expect(findComponent(services.documents.content(), ruins, 'collider')?.shape).toEqual({ kind: 'mesh', build: 'triangles' });

    services.documents.undo();
    expect(services.documents.content().entities.get(ruins)).toBeUndefined();
    expect(findComponent(services.documents.content(), ruins, 'collider')).toBeUndefined();
  });

  it('comes with none when its settings do not ask', () => {
    const chair = dropped(CHAIR);

    expect(findComponent(services.documents.content(), chair, 'model')?.assetId).toBe(CHAIR);
    expect(findComponent(services.documents.content(), chair, 'collider')).toBeUndefined();
  });
});

describe('a collider in Play', () => {
  it('is played with the physics material it links, which is not called missing', async () => {
    const ICE = fixedId('asset', 'ice');
    const cube = createEntity('Cube', [...createMeshEntity('box').components, { ...colliderType.create(), materialId: ICE }]);
    const services = testServices({ registries });
    services.documents.load(sceneWith([cube]));
    seedDocuments(services.assets, physicsMaterialKind, new Map([[ICE, { ...createPhysicsMaterial(), friction: 0 }]]));

    const { world } = await worldRigOn(registries, { libraries: [...readPlayInputs(services).libraries] })([cube]);

    expect(world.warnings.filter((line) => line.includes('"Cube"'))).toEqual([]);
  });
});
