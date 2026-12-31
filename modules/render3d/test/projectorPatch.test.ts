import { HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, ProjectorLight, Scene, Texture } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countingRenderer } from '../../../packages/runtime/test/render/rendererInNode';

/**
 * three 0.185 chooses by a branch between a projector's colour with its image
 * and its colour without. What that colour is the first to ask for, the normal
 * its shadow is biased along, was then computed in the branch alone, and every
 * light made after the projector read zero for it wherever the image is not: a
 * hemisphere light lit each face by half its sky and half its ground, a shadow
 * lost its normal bias. The edit view makes a scene's lights by id and a game in
 * the scene's order, so the two lit one scene differently.
 *
 * The branch also held the image to its shadow's depth: closer to the projector
 * than *Shadow near*, half a metre, a floor got its light without the image, or
 * none at all from one that casts a shadow, computed in the branch as well.
 *
 * `patches/three+0.185.1.patch` leaves only the image to the branch, whatever
 * its depth.
 *
 * Asked of the shader the installed build writes: what breaks is the patch
 * silently not being applied, after an install without the `postinstall` or a
 * version that moves the lines.
 */
describe.each([
  ['WebGPU', false],
  ['WebGL', true],
])('the projector patch, on %s', (_name, forceWebGL) => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The fragment shader of a floor lit by a projector that throws an image, and by a light made after it. */
  async function shaderOfFloor(): Promise<string | null> {
    const projector = new ProjectorLight();
    projector.castShadow = true;
    projector.map = new Texture({ width: 4, height: 4 });
    const floor = new Mesh(new PlaneGeometry(), new MeshStandardMaterial());
    floor.receiveShadow = true;
    const scene = new Scene().add(projector, new HemisphereLight(), floor);
    const { renderer } = await countingRenderer({ forceWebGL });
    renderer.shadowMap.enabled = true;
    return (await renderer.debug.getShaderAsync(scene, new PerspectiveCamera(), floor)).fragmentShader;
  }

  it('computes for every fragment the normal that the lights made after a projector read', async () => {
    // One tab in is what every fragment runs; deeper is inside a branch.
    expect(await shaderOfFloor()).toMatch(/^\tnormalWorld = /m);
  });

  it('throws the image at any depth: two coordinates say where it falls', async () => {
    expect(await shaderOfFloor()).toMatch(/\.xy \* vec2(<f32>)?\( 2\.0 \)/);
  });
});
