import type { Infer, Schema } from '../../fieldSchema';
import { defineAssetKind } from '../kindDefinition';

/*
 * The kinds the editor writes itself, plus the two source kinds.
 *
 * One file because none of them has much to decide: a prefab and a material
 * come out of the editor already shaped, and a script is a module.
 */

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
  settings: materialSettings,
});

export const physicsMaterialKind = defineAssetKind({
  id: 'physicsMaterial',
  version: 1,
  label: 'Physics material',
  plural: 'Physics materials',
  settings: {},
});

export const prefabKind = defineAssetKind({ id: 'prefab', version: 1, label: 'Prefab', plural: 'Prefabs', settings: {} });

export const shaderKind = defineAssetKind({ id: 'shader', version: 1, label: 'Shader', plural: 'Shaders', settings: shaderSettings });

export const scriptKind = defineAssetKind({ id: 'script', version: 1, label: 'Script', plural: 'Scripts', settings: {} });
