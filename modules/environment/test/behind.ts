import { assertDefined } from '@three-studio/core';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import {
  Color,
  Mesh,
  NodeMaterial,
  PMREMGenerator,
  RenderTarget,
  type BufferGeometry,
  type Node,
  type Object3D,
  type Scene,
  type Texture,
} from 'three/webgpu';
import { vi } from 'vitest';

/** What a sky is drawn with in a scene. */
export function domeIn(scene: Scene): Mesh<BufferGeometry, NodeMaterial> {
  return assertDefined(scene.children.find(isDome), 'its dome');
}

const isDome = (object: Object3D): object is Mesh<BufferGeometry, NodeMaterial> =>
  object instanceof Mesh && object.material instanceof NodeMaterial;

/** What is drawn behind a scene, as a frame shows it: a colour, the image a dome reads, or the analytic sky's own mesh. */
export function behind(scene: Scene): Color | Texture | SkyMesh | null {
  const dome = scene.children.find(isDome);
  if (dome instanceof SkyMesh) return dome;
  if (dome !== undefined) return assertDefined(imagesOf(dome.material)[0], 'its image');
  return scene.background instanceof Color ? scene.background : null;
}

/** The images a material reads, in the order it does. */
export function imagesOf({ colorNode }: NodeMaterial): readonly Texture[] {
  const images: Texture[] = [];
  const read = (node: Node): void => {
    if ('isTextureNode' in node && 'value' in node && isTexture(node.value)) images.push(node.value);
  };
  colorNode?.traverse(read);
  return images;
}

const isTexture = (value: unknown): value is Texture => typeof value === 'object' && value !== null && 'isTexture' in value;

/** What each light captured from now on is of, as `read` tells it at that moment. Nothing is drawn by a renderer never started. */
export function watchCaptures<T>(read: (scene: Scene) => T): readonly T[] {
  const captured: T[] = [];
  const { fromScene } = PMREMGenerator.prototype;
  vi.spyOn(PMREMGenerator.prototype, 'fromScene').mockImplementation(function (this: PMREMGenerator, scene, sigma, near, far, options) {
    captured.push(read(scene));
    const started = Reflect.get(this, '_hasInitialized') === true;
    return started ? fromScene.call(this, scene, sigma, near, far, options) : (options?.renderTarget ?? new RenderTarget());
  });
  return captured;
}
