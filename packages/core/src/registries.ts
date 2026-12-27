import { Registry } from './Registry';
import type { AssetImporter } from './assets/import/AssetImporter';
import type { AssetKindId, AssetSettings } from './assets/kind';
import type { AssetKindDefinition } from './assets/kindDefinition';
import type { ComponentDefinition } from './components/registry';
import type { ImporterId, SettingId, StarterId } from './ids';
import type { ComponentTypeId } from './scene/schema';
import type { StarterDefinition } from './scene/starter';
import type { Setting } from './settings/setting';

/*
 * What the core's registries are, apart from what the kernel puts in them,
 * which `activate.ts` lists. Every function a registry is handed to reads this
 * file — the scene's queries among them — and a type the kernel registers may
 * call those: a Rigid Body asks which colliders ride it. Had this file listed
 * the built-ins too, that type would import itself through the scene's queries.
 */

/**
 * What the core knows by registration: the component types, the asset kinds,
 * the formats a file is imported from, the settings, and what a project's
 * first scene holds.
 *
 * Made by a composition root, filled by activating, and handed to every
 * function that reads one — decoding a scene, expanding prefabs, walking
 * references, telling what a file is. Nothing registers by being imported: a
 * type or a format the root does not activate is one this window, page or
 * process does not know.
 */
export interface CoreRegistries {
  readonly components: Registry<ComponentTypeId, ComponentDefinition>;
  /** What an asset is: its settings' schema, its label. Registered before the importers that name it. */
  readonly assetKinds: Registry<AssetKindId, AssetKindDefinition<AssetSettings, unknown, CoreRegistries>>;
  readonly importers: Registry<ImporterId, AssetImporter>;
  /** Every setting of both scopes, in the order their pages show them. */
  readonly settings: Registry<SettingId, Setting<unknown>>;
  /** What a brand new project opens with, each at the rank it declares. */
  readonly starters: Registry<StarterId, StarterDefinition>;
}

/** The core's registries, empty. A root fills them by activating. */
export function createCoreRegistries(): CoreRegistries {
  return {
    components: new Registry('component type', ({ order }) => order),
    assetKinds: new Registry('asset kind', ({ order }) => order),
    importers: new Registry('importer'),
    settings: new Registry('setting'),
    starters: new Registry('starter', ({ order }) => order),
  };
}
