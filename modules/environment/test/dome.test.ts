import { Group, OrthographicCamera, PerspectiveCamera, Scene, Texture, Vector3, type Camera, type Mesh } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countingRenderer } from '../../../packages/runtime/test/render/rendererInNode';
import { aimAtSun, ImageDome, ProceduralDome } from '../src/runtime/dome';
import { imagesOf } from './behind';
import { skySource } from './scenes';

/*
 * What a sky is seen as, on its own: a mesh in the scene, which goes where the
 * camera is as it is drawn. `onBeforeRender` is an ordinary function a test can
 * call, and the shaders are three's to write, with no device under them.
 */

/** An image of 4,096 pixels by 2,048. */
const picture = () => new Texture({ width: 4096, height: 2048 });

describe.each([
  [
    'the analytic sky',
    () => {
      const dome = new ProceduralDome();
      dome.show(skySource('procedural'));
      return dome.mesh;
    },
    true,
  ],
  [
    'an image',
    () => {
      const dome = new ImageDome();
      dome.show(picture());
      return dome.mesh;
    },
    false,
  ],
])('the dome of %s', (_name, made, inTheFog) => {
  /** What the renderer does, with only the arguments the hook reads. */
  function drawnFrom(camera: Camera, ...rig: readonly Group[]): Mesh {
    const mesh = made();
    const scene = new Scene().add(mesh, ...rig);
    if (rig.length === 0) scene.add(camera);
    scene.updateMatrixWorld(true);
    Reflect.apply(mesh.onBeforeRender, mesh, [null, scene, camera, mesh.geometry, mesh.material, null]);
    return mesh;
  }

  it('is around a camera at the root, which is the editor’s', () => {
    const camera = new PerspectiveCamera();
    camera.position.set(8, 6, 12);
    expect(drawnFrom(camera).position.toArray()).toEqual([8, 6, 12]);
  });

  /*
   * The one that was failing. A game's camera hangs from its entity's container,
   * which is what a controller moves, and leaves `camera.position` an eye height
   * near nothing. A sky placed from that stayed at the origin, outside its own
   * ten-unit box, and the game rendered a black sky while the water went on
   * reflecting one.
   */
  it('is around a camera that hangs from its entity, moved and turned, which is a game’s', () => {
    const container = new Group();
    container.position.set(120, 0, -45);
    container.rotation.y = Math.PI / 2;
    const camera = new PerspectiveCamera();
    // What a component driving it writes: an eye height, in the entity's frame.
    camera.position.set(0, 1.7, -10);
    container.add(camera);

    const { position } = drawnFrom(camera, container);
    // A quarter turn: the rig's local -Z points down world -X.
    expect(position.distanceTo(new Vector3(110, 1.7, -45))).toBeCloseTo(0);
  });

  it.each([
    ['a square one', 5, 5],
    ['one four times as wide as high', 20, 5],
  ])('covers the view of an orthographic camera, %s', (_view, halfWidth, halfHeight) => {
    const camera = new OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, 0.1, 1000);
    const mesh = drawnFrom(camera);
    // It sees as wide at any depth, where the other sees around itself: ten units are a patch in the middle.
    mesh.geometry.computeBoundingBox();
    const radius = (mesh.geometry.boundingBox?.max.x ?? 0) * mesh.scale.x;
    expect(radius).toBeGreaterThan(Math.hypot(halfWidth, halfHeight));
  });

  it(`is behind everything: drawn first, by no pass but the view’s, ${inTheFog ? 'in' : 'out of'} the fog`, () => {
    const mesh = made();
    expect(mesh.renderOrder).toBeLessThan(0);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.material).toMatchObject({ depthTest: false, depthWrite: false, fog: inTheFog, allowOverride: false });
  });
});

describe('an image drawn as a sky', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['WebGPU', false, /textureSampleLevel\(/],
    ['WebGL', true, /textureLod\(/],
  ])('is read at the level its pixels ask for, which %s would tell wrongly where its edges meet', async (_name, forceWebGL, atLevel) => {
    const { renderer } = await countingRenderer({ forceWebGL });
    const { mesh } = new ImageDome();
    const { fragmentShader } = await renderer.debug.getShaderAsync(new Scene().add(mesh), new PerspectiveCamera(), mesh);
    expect(fragmentShader).toMatch(atLevel);
    expect(fragmentShader).not.toMatch(/textureSample\(|texture\(/);
  });

  it('is another image with no program built again, and its blur one more', () => {
    const dome = new ImageDome();
    const { material } = dome.mesh;
    dome.show(picture());
    const { version } = material;
    const other = new Texture({ width: 2, height: 1 });
    dome.show(other, null, { intensity: 2, rotation: 1 });
    expect(imagesOf(material)).toEqual([other]);
    expect(dome.mesh.rotation.y).toBe(1);
    expect(material.version).toBe(version);

    dome.show(other, new Texture(), { blur: 0.5 });
    expect(material.version).toBe(version + 1);
  });
});

/*
 * Pinned because two places have to agree on it: the sky puts its disc
 * somewhere, and water puts its glint somewhere, and a scene where those
 * disagree looks broken in a way that no test of either would catch.
 */
describe('the sun of the analytic sky', () => {
  const sunAt = (elevation: number, azimuth: number): readonly number[] => {
    const direction = new Vector3();
    aimAtSun(direction, { ...skySource('procedural'), elevation, azimuth });
    expect(direction.length()).toBeCloseTo(1);
    return direction.toArray().map((value) => Math.round(value * 1e6) / 1e6 + 0);
  };

  it('is straight up at a quarter turn above the horizon', () => {
    expect(sunAt(Math.PI / 2, 0)).toEqual([0, 1, 0]);
  });

  it('lies on the horizon at zero, and turns with the azimuth', () => {
    expect(sunAt(0, 0)).toEqual([0, 0, 1]);
    expect(sunAt(0, Math.PI / 2)).toEqual([1, 0, 0]);
  });
});
