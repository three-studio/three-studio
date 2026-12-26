import { defineAssetKind } from '@three-studio/core';

export type ScriptSettings = { readonly kind: 'script' };

declare module '@three-studio/core' {
  interface AssetKinds {
    script: ScriptSettings;
  }
}

/** A script's file: a module of TypeScript or JavaScript, read whole by what compiles it, with nothing to set. */
export const scriptKind = defineAssetKind({
  id: 'script',
  version: 1,
  label: 'Script',
  plural: 'Scripts',
  order: 80,
  settings: {},
});
