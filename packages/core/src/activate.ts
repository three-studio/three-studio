import { PrefabImporter } from './assets/import/importers/PrefabImporter';
import { TextureImporter } from './assets/import/importers/TextureImporter';
import { KERNEL_ASSET_KINDS } from './assets/kinds';
import { prefabInstanceType } from './components/prefabInstance';
import { combineDisposables, type Disposable } from './disposable';
import { PROJECT_SETTINGS } from './project/settings';
import { DEVICE_SETTINGS } from './devices/settings';
import { EDITOR_SETTINGS } from './settings/editor';
import { shortcutsBindings } from './settings/shortcuts';
import type { CoreRegistries } from './registries';

/** Registers the kernel's component type, asset kinds, importers and settings. Disposing takes them out again. */
export function activateCore(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(prefabInstanceType),
    ...KERNEL_ASSET_KINDS.map((kind) => registries.assetKinds.register(kind)),
    registries.importers.register(new PrefabImporter()),
    registries.importers.register(new TextureImporter()),
    ...[...PROJECT_SETTINGS, ...EDITOR_SETTINGS, ...DEVICE_SETTINGS, shortcutsBindings].map((setting) => registries.settings.register(setting)),
  ]);
}
