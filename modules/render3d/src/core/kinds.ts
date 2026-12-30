import { defineAssetKind, valueLibrary, variantFactory, type Infer, type Schema } from '@three-studio/core';
import { materialFields } from './material';

/* What a scene draws with besides its images: the models, the materials the editor writes, and a shader's source. */

/**
 * A model's file format and what only it decides, told apart by its `kind`.
 *
 * Chosen by the file's extension, never by the author, so its selector is not
 * drawn: its variant's rows follow the trunk's, under a rule.
 */
const formatField = {
  type: 'union',
  label: 'Format',
  default: 'gltf',
  shown: false,
  separatorBefore: true,
  variants: {
    gltf: {
      label: 'glTF',
      fields: {
        /** A glTF scene can contain cameras and punctual lights; usually not wanted. */
        importCameras: { type: 'boolean', label: 'Import cameras', default: false },
        importLights: { type: 'boolean', label: 'Import lights', default: false },
      },
    },
    fbx: {
      label: 'FBX',
      fields: {
        /**
         * What to do with `UCX_*` nodes.
         *
         * Unreal writes collision hulls into the FBX beside the geometry, under
         * that prefix by convention. Rendered, they are a box around the model;
         * they are also the empty normal layers that make three's FBXLoader
         * throw, which is what `patches/three+0.185.1.patch` is about.
         */
        collisionMeshes: {
          type: 'enum',
          label: 'Collision meshes',
          default: 'ignore',
          options: [
            { value: 'ignore', label: 'Ignore UCX_ nodes' },
            { value: 'keep', label: 'Import as geometry' },
          ],
        },
      },
    },
    obj: {
      label: 'OBJ',
      fields: {
        /** OBJ may declare no normals at all, and three shades those flat black. */
        computeNormals: { type: 'boolean', label: 'Compute normals if missing', default: true },
      },
    },
  },
} as const;

/**
 * What every model carries, whatever wrote it, then its format's own.
 *
 * `scale` is the field the import dialog exists for: an FBX out of Unreal is in
 * centimetres, so an ordinary tree arrives 2746 units tall and swallows the
 * camera. Applied to the loaded root, not baked into the file — the bytes on
 * disk stay the author's.
 */
export const modelSettings = {
  scale: { type: 'number', label: 'Scale', default: 1, min: 0.000001, step: 0.01 },
  /**
   * Which axis the file calls up.
   *
   * `z` rotates the root a quarter turn about X on load. Common, and not a
   * property of the format: glTF says Y-up in its spec and still arrives
   * rotated when it was converted from something that did not.
   */
  upAxis: {
    type: 'enum',
    label: 'Up axis',
    default: 'y',
    options: [
      { value: 'y', label: 'Y up' },
      { value: 'z', label: 'Z up' },
    ],
  },
  /** Off drops the file's materials for three's default, which is faster to look at. */
  importMaterials: { type: 'boolean', label: 'Import materials', default: true },
  importAnimations: { type: 'boolean', label: 'Import animations', default: true },
  /**
   * When the model is dropped into a scene, its entity gets the Collider Add
   * Component would give it: a mesh built from the model's triangles. A model
   * already placed keeps what it has.
   */
  generateColliders: { type: 'boolean', label: 'Generate colliders', default: false },
  /**
   * The longest side an image **inside this file** may reach, in pixels.
   *
   * Apart from a texture's `maxSize` because an embedded image is not an asset:
   * it has no sidecar, no id and no row in the project, so there is nowhere else
   * to say it. A glTF carrying two 8192-square JPEGs is 166 MB of download for a
   * scene that will never resolve them.
   */
  maxTextureSize: { type: 'number', label: 'Max texture size', default: 2048, min: 64, max: 16384, step: 64 },
  /**
   * Whether the geometry may be made smaller where the loss has been measured.
   *
   * On, because the loss is one nobody has ever reported seeing and the gain is
   * more than a third of a scanned model — the same bargain `maxTextureSize`
   * makes, and for the same reason: the author's file on disk is untouched, and
   * what this governs is a derived copy that can be thrown away. Beside the
   * texture cap because it is the same kind of question — how much of this file
   * is worth keeping — asked once by someone looking at it.
   *
   * What it costs today: a normal is stored in a byte per axis rather than a
   * float, which describes a direction to about half a degree. Invisible on a
   * scanned surface; it can band on a large, smooth, softly lit one, and this
   * is the switch to turn off when it does.
   */
  compressGeometry: { type: 'boolean', label: 'Compress geometry', default: true },
  format: formatField,
} as const satisfies Schema;

export type ModelSettings = { readonly kind: 'model' } & Infer<typeof modelSettings>;
export type ModelFormat = ModelSettings['format'];

declare module '@three-studio/core' {
  interface AssetKinds {
    model: ModelSettings;
    material: MaterialSettings;
    shader: ShaderSettings;
  }
}

export const modelKind = defineAssetKind({
  id: 'model',
  version: 1,
  label: 'Model',
  plural: 'Models',
  order: 10,
  settings: modelSettings,
});

/** A format's variant at its defaults, typed as the one asked for: what its importer starts from. */
export const modelFormat = variantFactory(formatField);

/**
 * A preset material's file, `{ version, material }`: the same `MaterialDef` a
 * mesh carries inline, which is what makes extraction a move rather than a
 * conversion. Another version is refused, named, and what links it plays its
 * own values: a newer build may have given the material something this one
 * would drop.
 *
 * 2 — the nine image slots are named for the id each holds, `colorMapId` where
 * 1 said `colorMap`.
 */
export const MATERIAL_ASSET_VERSION = 2;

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

export type MaterialSettings = { readonly kind: 'material' } & Infer<typeof materialSettings>;

export const materialKind = defineAssetKind({
  id: 'material',
  version: 1,
  label: 'Material',
  plural: 'Materials',
  order: 30,
  settings: materialSettings,
  library: valueLibrary({ suffix: '.material.json', version: MATERIAL_ASSET_VERSION, key: 'material', values: materialFields }),
});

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

export type ShaderSettings = { readonly kind: 'shader' } & Infer<typeof shaderSettings>;

export const shaderKind = defineAssetKind({
  id: 'shader',
  version: 1,
  label: 'Shader',
  plural: 'Shaders',
  order: 60,
  settings: shaderSettings,
});
