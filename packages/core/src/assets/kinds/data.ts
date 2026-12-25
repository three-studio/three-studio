import type { Infer, Schema } from '../../fieldSchema';
import { materialFields } from '../../scene/material';
import { physicsMaterialFields } from '../../scene/physicsMaterial';
import { decodePrefab, prefabJsonOf } from '../../scene/prefab';
import { defineAssetKind } from '../kindDefinition';
import { valueLibrary } from '../library';
import { eachComponent } from '../references';

/*
 * The kinds the editor writes itself, plus the two source kinds.
 *
 * One file because none of them has much to decide: a prefab and a material
 * come out of the editor already shaped, and a script is a module.
 */

/**
 * A preset material's file, `{ version, material }`: the same `MaterialDef` a
 * mesh carries inline, which is what makes extraction a move rather than a
 * conversion. Another version is refused, named, and what links it plays its
 * own values: a newer build may have given the material something this one
 * would drop.
 */
export const MATERIAL_ASSET_VERSION = 1;

/** A physics material's file, `{ version, material }`, as a material's is. */
export const PHYSICS_MATERIAL_ASSET_VERSION = 1;

export const materialSettings = {
  /**
   * `preset` is a serialized `MaterialDef` — plain PBR parameters. `tsl` is a
   * module that builds a `NodeMaterial` from three's node graph, and is what a
   * future node editor will emit. Told by the file's name, never chosen.
   */
  authoring: {
    type: 'enum',
    label: 'Authoring',
    default: 'preset',
    options: [
      { value: 'preset', label: 'Preset' },
      { value: 'tsl', label: 'TSL module' },
    ],
    shown: false,
  },
} as const satisfies Schema;

export const shaderSettings = {
  /**
   * A `render` shader feeds a material through TSL's `wgslFn`; a `compute`
   * shader is dispatched directly, which is how GPU culling, particles and
   * foliage scattering will work. Compute shaders are the exception, so they
   * are opted into by hand.
   */
  stage: {
    type: 'enum',
    label: 'Stage',
    default: 'render',
    options: [
      { value: 'render', label: 'Render' },
      { value: 'compute', label: 'Compute' },
    ],
  },
} as const satisfies Schema;

export type MaterialSettings = { readonly kind: 'material' } & Infer<typeof materialSettings>;
export type ShaderSettings = { readonly kind: 'shader' } & Infer<typeof shaderSettings>;
export type PhysicsMaterialSettings = { readonly kind: 'physicsMaterial' };
export type PrefabSettings = { readonly kind: 'prefab' };
export type ScriptSettings = { readonly kind: 'script' };

declare module '../kind' {
  interface AssetKinds {
    material: MaterialSettings;
    physicsMaterial: PhysicsMaterialSettings;
    prefab: PrefabSettings;
    shader: ShaderSettings;
    script: ScriptSettings;
  }
}

export const materialKind = defineAssetKind({
  id: 'material',
  version: 1,
  label: 'Material',
  plural: 'Materials',
  order: 30,
  settings: materialSettings,
  library: valueLibrary({ suffix: '.material.json', version: MATERIAL_ASSET_VERSION, values: materialFields }),
});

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
    values: physicsMaterialFields,
  }),
});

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

export const shaderKind = defineAssetKind({
  id: 'shader',
  version: 1,
  label: 'Shader',
  plural: 'Shaders',
  order: 60,
  settings: shaderSettings,
});

export const scriptKind = defineAssetKind({
  id: 'script',
  version: 1,
  label: 'Script',
  plural: 'Scripts',
  order: 80,
  settings: {},
});
