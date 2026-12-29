import type { ModelSettings } from '@three-studio/render3d/core';
import {
  Camera,
  Group,
  Light,
  Line,
  Mesh,
  MeshStandardNodeMaterial,
  Points,
  type AnimationClip,
  type Object3D,
} from 'three/webgpu';
import { disposeModel } from './resources';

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
