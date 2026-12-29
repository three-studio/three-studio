import type { ModelSettings, TextureSettings } from '@three-studio/core';
import {
  Camera,
  ClampToEdgeWrapping,
  Group,
  Light,
  type AnimationClip,
  Line,
  LinearSRGBColorSpace,
  Mesh,
  MeshStandardNodeMaterial,
  MirroredRepeatWrapping,
  Points,
  RepeatWrapping,
  SRGBColorSpace,
  type Object3D,
  type Texture,
  type Wrapping,
} from 'three/webgpu';
import { disposeModel } from './loadModel';

const WRAPPING: Record<TextureSettings['wrap'], Wrapping> = {
  clamp: ClampToEdgeWrapping,
  repeat: RepeatWrapping,
  mirror: MirroredRepeatWrapping,
};

/** Unreal writes its collision hulls into an FBX under this prefix. */
const COLLISION_PREFIX = 'UCX_';

/**
 * Applies what the author chose in the import dialog to a freshly loaded model.
 *
 * Run once, on the master, before it is cached and cloned: the settings belong
 * to the file, not to each entity that places it, and doing it per clone would
 * be the same work as many times as the model appears in a level.
 *
 * The transform goes on a wrapper rather than on the loaded root. Writing it
 * onto the root would overwrite whatever transform the file itself put there,
 * which for a great many exports is not identity — and the failure is a model
 * that is subtly in the wrong place, which reads as a bad export.
 */
export function applyModelSettings(
  loaded: Object3D,
  settings: ModelSettings,
  animations: readonly AnimationClip[] = [],
): Object3D {
  prune(loaded, settings);

  if (settings.format.kind === 'obj' && settings.format.computeNormals) {
    // OBJ may declare no normals at all, and three shades those flat black —
    // which reads as a broken material rather than as missing data.
    loaded.traverse((child) => {
      if (child instanceof Mesh && !child.geometry.getAttribute('normal')) child.geometry.computeVertexNormals();
    });
  }

  if (!settings.importMaterials) replaceMaterials(loaded);

  const root = new Group();
  root.name = loaded.name;
  root.add(loaded);
  // Onto the wrapper, from the loader's own list. FBX leaves its clips on the
  // group it returns and glTF keeps them beside the scene rather than on it —
  // so reading `gltf.scene` alone, which the cache did for a long time, dropped
  // every animation a glTF had. `Object3D.copy` slices this, so clones keep it.
  root.animations = settings.importAnimations ? [...animations] : [];
  loaded.animations = [];
  root.scale.setScalar(settings.scale);
  // A quarter turn back about X, which is what "the file calls Z up" amounts to
  // once it is sitting in a Y-up scene.
  if (settings.upAxis === 'z') root.rotation.x = -Math.PI / 2;
  return root;
}

/** Nodes the author asked not to bring in. Removed rather than hidden: an
 * invisible mesh still costs a draw-call decision, a bounding box and a pick. */
function prune(loaded: Object3D, settings: ModelSettings): void {
  const doomed: Object3D[] = [];
  const { format } = settings;

  loaded.traverse((child) => {
    if (format.kind === 'fbx' && format.collisionMeshes === 'ignore') {
      if (child.name.toUpperCase().startsWith(COLLISION_PREFIX)) {
        doomed.push(child);
        return;
      }
    }
    if (format.kind === 'gltf') {
      if (!format.importCameras && child instanceof Camera) doomed.push(child);
      if (!format.importLights && child instanceof Light) doomed.push(child);
    }
  });

  for (const child of doomed) {
    child.removeFromParent();
    disposeModel(child);
  }
}

function replaceMaterials(loaded: Object3D): void {
  // One shared material, not one per mesh: the point of turning materials off
  // is to see the shape, and forty copies of the same grey is forty pipelines.
  const plain = new MeshStandardNodeMaterial();
  loaded.traverse((child) => {
    if (!(child instanceof Mesh || child instanceof Line || child instanceof Points)) return;
    for (const material of [child.material].flat()) material.dispose();
    child.material = plain;
  });
}

/**
 * What of an asset's import settings every use of it starts from, and may say
 * otherwise: a material sets the colour space per slot, because whether a map is
 * colour or data is a property of what it is plugged into rather than of the
 * file — the same image can legitimately be a base colour on one mesh and a mask
 * on another.
 */
export function applyTextureBaseline(texture: Texture, settings: TextureSettings): void {
  texture.colorSpace = settings.colorSpace === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
  texture.wrapS = WRAPPING[settings.wrap];
  texture.wrapT = WRAPPING[settings.wrap];
}

/**
 * Applies a texture asset's import settings to the image read from it, once.
 * Mipmaps, `flipY` and anisotropy have no per-use answer, so this is the only
 * place they are decided.
 *
 * *Flip Y* on is a picture that stands upright, and what that takes is its
 * reader's to say, in the `flipY` it gives: most hand over the top row first,
 * three's reader of OpenEXR the bottom one. Written over what that one said,
 * the setting drew every EXR upside down, a sky with its ground above.
 */
export function applyTextureSettings(texture: Texture, settings: TextureSettings): void {
  applyTextureBaseline(texture, settings);
  texture.flipY = settings.flipY === texture.flipY;
  texture.generateMipmaps = settings.generateMipmaps;
  texture.anisotropy = settings.anisotropy;
  texture.needsUpdate = true;
}
