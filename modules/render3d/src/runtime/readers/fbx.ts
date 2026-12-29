import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import type { LoadedModel } from './loaded';

/**
 * An FBX: a `Group` already, with its clips on `animations`. three maps its
 * Phong materials onto node materials at render time, so nothing more is needed.
 */
export async function readFbx(url: string): Promise<LoadedModel> {
  const group = await new FBXLoader().loadAsync(url);
  return { object: group, animations: group.animations };
}
