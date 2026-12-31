import { defaultSettings, noOverrides, type AssetEntry, type AssetId, type AssetKind, type SceneDoc } from '@three-studio/core';
import { World } from '@three-studio/runtime';
import type { AssetCache } from '@three-studio/runtime/assets/AssetCache';
import { StudioTime } from '@three-studio/runtime/time/StudioTime';
import type { Renderer } from 'three/webgpu';
import { onTestFinished } from 'vitest';
import { digestProjection, type ProjectionDigest } from '../../runtime/test/sceneDigest';
import type { EditorRegistries } from '../src/registries';
import { NO_RELOADS, reloadedSince } from '../src/services/assets';
import { createConsoleService } from '../src/services/console';
import type { EditorServices } from '../src/services/services';
import { createEditorProjection, type EditorProjection, type EditorProjectionOptions } from '../src/viewport/editorProjection';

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
export function editViewOf(
  registries: EditorRegistries,
  services: EditorServices,
  { assets = services.project.cache, renderer = null }: { readonly assets?: AssetCache; readonly renderer?: Renderer | null } = {},
) {
  const { libraries, reloads } = services.assets.store.getState();
  const projection = createEditorProjection({
    document: services.documents.expanded().scene,
    registries,
    assets,
    settings: noOverrides(),
    libraries,
    reloads,
    time: new StudioTime(),
    console: services.console,
    renderer,
  });
  const follow = async () => {
    projection.follow(services.documents, services.assets);
    await projection.binder.whenLoaded();
  };
  return { projection, follow };
}

/** What a window hands its edit view and its game alike. */
export type Shared = Pick<EditorProjectionOptions, 'registries' | 'assets' | 'settings' | 'libraries' | 'renderer'>;

/**
 * The edit view of a scene, with no canvas and no device under it, what it
 * loads landed: what `World.play` awaits on its own side. Read before it, one
 * would compare a finished scene against one still waiting for a file.
 */
export async function edited(document: SceneDoc, shared: Shared): Promise<EditorProjection> {
  const projection = createEditorProjection({ ...shared, document, reloads: NO_RELOADS, time: new StudioTime(), console: createConsoleService() });
  onTestFinished(() => projection.world.dispose());
  await projection.binder.whenLoaded();
  return projection;
}

/** The game Play runs of it: the real `World` rather than a stand-in for it. */
export async function played(document: SceneDoc, shared: Shared): Promise<World> {
  const world = await World.play({ ...shared, document, time: new StudioTime() });
  onTestFinished(() => world.dispose());
  return world;
}

/** What a world draws. */
export function digestOf(world: World): ProjectionDigest {
  world.prepareDraw();
  return digestProjection(world.scene, world.binder);
}

/** A window's two views of a scene on its one cache: the edit view's, and a game's under way. */
export async function drawnTwice(registries: EditorRegistries, services: EditorServices, scene: SceneDoc, renderer: Renderer | null = null) {
  const { cache } = services.project;
  services.documents.load(scene);
  const { projection, follow } = editViewOf(registries, services, { renderer });
  const { libraries } = services.assets.store.getState();
  const world = await World.play({ registries, time: new StudioTime(), assets: cache, libraries, document: scene, settings: noOverrides(), renderer });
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
