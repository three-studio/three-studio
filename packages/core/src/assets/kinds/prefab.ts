import { decodePrefab, prefabJsonOf } from '../../scene/prefab';
import { defineAssetKind } from '../kindDefinition';
import { eachComponent } from '../references';

export type PrefabSettings = { readonly kind: 'prefab' };

declare module '../kind' {
  interface AssetKinds {
    prefab: PrefabSettings;
  }
}

export const prefabKind = defineAssetKind({
  id: 'prefab',
  version: 1,
  label: 'Prefab',
  plural: 'Prefabs',
  order: 50,
  settings: {},
  // The file holds no id: the asset's, its sidecar's, is the one it is read under.
  library: {
    suffix: '.prefab.json',
    decode: decodePrefab,
    encode: prefabJsonOf,
    *components(prefab) {
      for (const [, component] of eachComponent(prefab)) yield component;
    },
  },
});
