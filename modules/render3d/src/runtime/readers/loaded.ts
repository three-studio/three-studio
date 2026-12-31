import type { AnimationClip, Object3D } from 'three/webgpu';

/** What a reader makes of a file, whatever its format. */
export interface LoadedModel {
  object: Object3D;
  /**
   * The clips the file declares.
   *
   * Handed back separately rather than left on the object because glTF keeps
   * them beside the scene rather than on it — reading `gltf.scene` alone, which
   * is what the cache did for a long time, silently drops every animation a
   * glTF has.
   */
  animations: readonly AnimationClip[];
}
