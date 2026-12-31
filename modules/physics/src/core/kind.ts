import { defineAssetKind, valueLibrary } from '@three-studio/core';
import { physicsMaterialFields } from './physicsMaterial';

/** A physics material's file, `{ version, material }`, as a material's is. */
export const PHYSICS_MATERIAL_ASSET_VERSION = 1;

export type PhysicsMaterialSettings = { readonly kind: 'physicsMaterial' };

declare module '@three-studio/core' {
  interface AssetKinds {
    physicsMaterial: PhysicsMaterialSettings;
  }
}

export const physicsMaterialKind = defineAssetKind({
  id: 'physicsMaterial',
  version: 1,
  label: 'Physics material',
  plural: 'Physics materials',
  order: 40,
  settings: {},
  library: valueLibrary({
    suffix: '.physics-material.json',
    version: PHYSICS_MATERIAL_ASSET_VERSION,
    key: 'material',
    values: physicsMaterialFields,
  }),
});
