import { noOverrides } from '@three-studio/core';
import { Group, Scene } from 'three/webgpu';
import { AssetCache, type LoaderRegistries } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { batches } from '../src/MeshBatcher';
import type { SceneBinderOptions } from '../src/SceneBinder';
import { materials } from '../src/SharedMaterials';
import type { SystemContext } from '../src/systems/ComponentSystem';
import { ResourceArena } from '../src/systems/ResourceArena';
import { StudioTime } from '../src/time/StudioTime';
import { CameraClaims } from '../src/world/cameras';
import { SceneSlots } from '../src/world/slots';

/*
 * What a world gives its binder, and its binder its systems, for the tests that
 * build one of the two by hand: a project with no file, every setting at its
 * default, and whatever the test hands of its own.
 */

/** An empty cache: no asset of the project has a file. */
const noFiles = (registries: LoaderRegistries): AssetCache =>
  new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 });

export function binderOptions(
  registries: SceneBinderOptions['registries'] & LoaderRegistries,
  own: Partial<SceneBinderOptions> = {},
): SceneBinderOptions {
  const scene = own.scene ?? new Scene();
  return {
    scene,
    mode: 'play',
    registries,
    assets: own.assets ?? noFiles(registries),
    settings: noOverrides(),
    cameras: new CameraClaims(),
    slots: new SceneSlots(scene),
    time: new StudioTime(),
    ...own,
  };
}

/**
 * What a system mounted with no binder is handed: whatever it loads late is
 * taken, where a binder asks whether it is still mounted.
 *
 * Its clock is its own, never the document's: `install()` is not called, so
 * three's `time` node is left alone. Nothing provides a sun.
 */
export function systemContext(registries: LoaderRegistries, own: Partial<SystemContext> = {}): SystemContext {
  const scene = own.scene ?? new Scene();
  const ctx: SystemContext = {
    scene,
    root: new Group(),
    renderer: null,
    assets: own.assets ?? noFiles(registries),
    libraries: new Map(),
    settings: noOverrides(),
    time: new StudioTime(),
    cameras: new CameraClaims(),
    slots: new SceneSlots(scene),
    arena: new ResourceArena(),
    attach: () => true,
    ...own,
  };
  // What the kernel's systems ask of its drawings.
  for (const drawing of [materials, batches]) drawing.create(ctx);
  return ctx;
}
