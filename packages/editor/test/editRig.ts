import { defaultSettings, noOverrides, type AssetEntry, type AssetId, type AssetKind, type SceneDoc } from '@three-studio/core';
import { World } from '@three-studio/runtime';
import type { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import { onTestFinished } from 'vitest';
import type { EditorRegistries } from '../src/registries';
import { reloadedSince } from '../src/services/assets';
import type { EditorServices } from '../src/services/services';
import { createEditorProjection } from '../src/viewport/editorProjection';

/** An asset as a window's manifest lists it, at its kind's defaults. */
export function assetEntry(registries: EditorRegistries, id: AssetId, kind: AssetKind, path: string, hash = 'h'): AssetEntry {
  return {
    id,
    name: path.slice(path.lastIndexOf('/') + 1, path.indexOf('.')),
    kind,
    path,
    folder: path.slice('assets/'.length, path.lastIndexOf('/')),
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash,
    settings: defaultSettings(registries, kind, path),
    importedPath: null,
  };
}

/** The edit view of a window's document, and a frame of it as the viewport runs one, with what it loads landed. */
export function editViewOf(registries: EditorRegistries, services: EditorServices, assets: AssetCache = services.project.cache) {
  const projection = createEditorProjection({
    document: services.documents.expanded().scene,
    registries,
    assets,
    settings: noOverrides(),
    libraries: services.assets.store.getState().libraries,
    time: new StudioTime(),
    console: services.console,
  });
  const follow = async () => {
    projection.follow(services.documents, services.assets);
    await projection.binder.whenLoaded();
  };
  return { projection, follow };
}

/** A window's two views of a scene on its one cache: the edit view's, and a game's under way. */
export async function drawnTwice(registries: EditorRegistries, services: EditorServices, scene: SceneDoc) {
  const { cache } = services.project;
  services.documents.load(scene);
  const { projection, follow } = editViewOf(registries, services);
  const { libraries } = services.assets.store.getState();
  const world = await World.play({ registries, time: new StudioTime(), assets: cache, libraries, document: scene, settings: noOverrides() });
  onTestFinished(() => world.dispose());
  let seen = 0;
  return {
    edit: projection.scene,
    game: world.scene,
    /** A frame of the window's: the edit view's, then the game's, as the viewport runs them. */
    frame: async () => {
      cache.beginFrame();
      const followed = follow();
      const { reloads } = services.assets.store.getState();
      for (const id of reloadedSince(reloads, seen)) world.reloadAsset(id);
      seen = reloads.count;
      world.frame(1 / 60);
      await followed;
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Both drawn, with what has landed.
      for (const view of [projection.world, world]) view.prepareDraw();
    },
  };
}
