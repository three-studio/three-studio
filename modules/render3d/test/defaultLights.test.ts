import {
  createEntity,
  createPrefabInstance,
  fixedId,
  noOverrides,
  prefabKind,
  type SceneDoc,
} from '@three-studio/core';
import { createLightEntity, createMeshEntity } from '@three-studio/render3d/core';
import { AssetCache, NULL_ASSET_RESOLVER, StudioTime, World, type WorldOptions } from '@three-studio/runtime';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Light } from 'three/webgpu';
import { describe, expect, it, onTestFinished } from 'vitest';
import { prefabWith, sceneWith } from '../../../packages/core/test/fixtures';
import { addEntity } from '../../../packages/editor/src/commands/sceneCommands';
import { StageContext } from '../../../packages/editor/src/panels/stage';
import { ViewportStats } from '../../../packages/editor/src/panels/stageItems';
import { RegistriesContext } from '../../../packages/editor/src/registriesContext';
import type { PlayState } from '../../../packages/editor/src/services/play';
import { ServicesContext } from '../../../packages/editor/src/servicesContext';
import { createEditorProjection } from '../../../packages/editor/src/viewport/editorProjection';
import { viewState } from '../../../packages/editor/src/viewport/viewState';
import { seedDocuments, testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

/*
 * The edit view lights a scene that holds no light, so that an author's first
 * cube is no black square, and says it: Play and a build have no such pair.
 */

const registries = windowRegistries();

const optionsFor = (document: SceneDoc): WorldOptions & { document: SceneDoc } => ({
  time: new StudioTime(),
  document,
  registries,
  assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
  settings: noOverrides(),
});

/** The lights that light a world and that its document does not hold. */
function addedLights({ scene, binder }: World): string[] {
  const lights: string[] = [];
  for (const child of scene.children) {
    if (child !== binder.root) child.traverseVisible((object) => object instanceof Light && lights.push(object.type));
  }
  return lights;
}

/** A window on `scene`: its edit view brought up to date, and its stats box. */
function windowOn(scene: SceneDoc) {
  const services = testServices({ registries });
  services.documents.load(scene);
  const { reloads } = services.assets.store.getState();
  const projection = createEditorProjection({ ...optionsFor(scene), registries, reloads, console: services.console });
  onTestFinished(() => projection.world.dispose());
  return {
    services,
    lights: () => {
      projection.follow(services.documents, services.assets);
      return addedLights(projection.world);
    },
    stats: (playState: PlayState = 'stopped') => {
      const view = viewState({ playState, gameShown: playState !== 'stopped', gameHasKeys: false, gameHasMouse: false });
      return renderToStaticMarkup(
        createElement(
          RegistriesContext.Provider,
          { value: registries },
          createElement(
            ServicesContext.Provider,
            { value: services },
            createElement(StageContext.Provider, { value: { view, holdingScreen: false } }, createElement(ViewportStats)),
          ),
        ),
      );
    },
  };
}

const PAIR = ['HemisphereLight', 'DirectionalLight'];
const LINE = 'Editor default';

describe('the edit view’s default lights', () => {
  it('light a scene that holds none, go with its first light and come back with its undo', () => {
    const { services, lights, stats } = windowOn(sceneWith([createMeshEntity('box')]));
    expect(lights()).toEqual(PAIR);
    expect(stats()).toContain(LINE);

    addEntity(services.documents, createLightEntity('point'));
    expect(lights()).toEqual([]);
    expect(stats()).not.toContain(LINE);

    services.documents.undo();
    expect(lights()).toEqual(PAIR);
    expect(stats()).toContain(LINE);
  });

  it('go for a light a prefab brings, which no entity of the document holds', () => {
    const LAMP = fixedId('asset', 'lamp');
    const { services, lights, stats } = windowOn(sceneWith([createEntity('Street Lamp', [createPrefabInstance(LAMP)])]));
    // The prefab's file not read yet: the instance brings nothing.
    expect(lights()).toEqual(PAIR);

    const bulb = createLightEntity('point');
    seedDocuments(services.assets, prefabKind, new Map([[LAMP, { ...prefabWith('Lamp', [bulb], bulb.entity.id), id: LAMP }]]));
    expect(lights()).toEqual([]);
    expect(stats()).not.toContain(LINE);
  });

  it('follow the document shown: a scene loaded in place of another', () => {
    const unlit = sceneWith([createMeshEntity('box')]);
    const { services, lights } = windowOn(unlit);
    expect(lights()).toEqual(PAIR);
    services.documents.load(sceneWith([createLightEntity('spot')]));
    expect(lights()).toEqual([]);
    services.documents.load(unlit);
    expect(lights()).toEqual(PAIR);
  });

  it('are never in Play, whose stats say nothing of them', async () => {
    const scene = sceneWith([createMeshEntity('box')]);
    const world = await World.play(optionsFor(scene));
    onTestFinished(() => world.dispose());
    expect(addedLights(world)).toEqual([]);

    const { stats } = windowOn(scene);
    expect([stats('playing'), stats('paused')].filter((box) => box.includes(LINE))).toEqual([]);
  });
});
