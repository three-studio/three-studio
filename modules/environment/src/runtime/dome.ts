import type { Disposable } from '@three-studio/core';
import type { ProceduralSky } from '@three-studio/environment/core';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import {
  cameraProjectionMatrix,
  dFdx,
  dFdy,
  equirectUV,
  log2,
  max,
  mix,
  modelViewMatrix,
  nodeObject,
  pmremTexture,
  positionGeometry,
  texture,
  uniform,
  vec4,
} from 'three/tsl';
import {
  BackSide,
  Mesh,
  NodeMaterial,
  OrthographicCamera,
  SphereGeometry,
  type BufferGeometry,
  type Texture,
  type Vector3,
} from 'three/webgpu';

/*
 * What a sky is seen as: something around whatever camera draws it, before
 * everything else and behind it all. It hangs in three's `Scene` itself, see
 * `Backdrop`.
 */

/** Has `mesh`, one unit wide, drawn behind everything, around the camera, and by no pass but a view's own. */
function drawBehind({ mesh }: { readonly mesh: Mesh<BufferGeometry, NodeMaterial> }): void {
  const { material } = mesh;
  material.side = BackSide;
  // Its size is then nothing's business: it is in front of nothing, and nothing cuts a hole in it.
  material.depthTest = false;
  material.depthWrite = false;
  material.allowOverride = false;
  // Finite rather than `-Infinity`: the sort is `a.renderOrder - b.renderOrder`
  // (`RenderList.js`), and two infinities give `NaN`.
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;

  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    // The camera's *world* position, not `camera.position`: a game's camera
    // hangs from its entity, which is what moves. A sky placed from the other
    // stayed at the origin, and the game drew black while its water went on
    // reflecting a sky. Into `position`, since it hangs from the `Scene`.
    camera.getWorldPosition(mesh.position);
    mesh.scale.setScalar(camera instanceof OrthographicCamera ? widthAround(camera) : 10);
    // Said again, the scene's matrices being computed before the draw. It lands
    // on this frame: the hook runs at the head of `renderObject`, before the
    // node that reads `matrixWorld` for the model matrix is updated.
    mesh.updateMatrixWorld(true);
  };
}

/** What an orthographic camera sees is as wide at any depth: three's own margin, or what covers a very wide view. */
function widthAround({ projectionMatrix }: OrthographicCamera): number {
  const [acrossInverse = 1, , , , , upInverse = 1] = projectionMatrix.elements;
  return Math.max(6 / upInverse, 2.2 * Math.hypot(1 / acrossInverse, 1 / upInverse));
}

/** The blur from which a capture's faces of 256 pixels have every level it takes. */
const CAPTURED_BLUR = 0.05;

/**
 * A sky read from its equirectangular image.
 *
 * three draws one from a cubemap that it makes of the image first, each face as
 * tall as the image: 201 MB of GPU memory for one of 4,096 pixels that stores
 * light, beside the 90 of the image.
 */
export class ImageDome implements Disposable {
  /** Its own direction is the image's, so that turning the one turns the other. */
  private readonly direction = positionGeometry.normalize();
  private readonly texelsPerRadian = uniform(1);
  private readonly image;
  private readonly blur = uniform(0);
  /** What the blur is read from; `null` for a sharp image. */
  private blurred: Texture | null = null;
  private readonly intensity = uniform(1);
  readonly mesh: Mesh<BufferGeometry, NodeMaterial>;

  constructor() {
    const { direction, texelsPerRadian } = this;
    // The level is said, by how far the direction turns from one pixel to the
    // next. The GPU tells it by the coordinates, which jump from one edge of the
    // image to the other where the two meet: a line drawn from the last level.
    const radians = max(dFdx(direction).length(), dFdy(direction).length());
    this.image = texture(undefined, equirectUV(direction), log2(radians.mul(texelsPerRadian)).max(0));

    const material = new NodeMaterial();
    // As three draws an image behind a scene. The analytic sky is in the fog, as far as the camera sees: it is the fog's colour.
    material.fog = false;
    // On the far plane, whatever the camera's: neither of its two cuts it.
    material.vertexNode = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(positionGeometry, 1)).xyww;
    this.mesh = new Mesh(new SphereGeometry(0.5, 32, 32), material);
    drawBehind(this);
    this.paint();
  }

  /**
   * @param blurred The light `image` casts, captured, each level of which is the
   *   image at a blur; `null` for one drawn sharp.
   */
  show(image: Texture, blurred: Texture | null = null, { intensity = 1, blur = 0, rotation = 0 } = {}): void {
    this.image.value = image;
    this.texelsPerRadian.value = image.width / (2 * Math.PI);
    this.intensity.value = intensity;
    this.blur.value = blur;
    this.mesh.rotation.y = rotation;
    if (blurred === this.blurred) return;
    this.blurred = blurred;
    this.paint();
  }

  private paint(): void {
    const { blur, blurred, direction, image, intensity } = this;
    const { material } = this.mesh;
    // A blur too small for the capture to have its level is the sharp image fading into the first it has.
    const seen = blurred === null ? image : mix(image, pmremTexture(blurred, direction, blur), blur.div(CAPTURED_BLUR).min(1));
    material.colorNode = seen.mul(intensity);
    material.needsUpdate = true;
  }

  dispose(): void {
    free(this.mesh);
  }
}

/** Points `direction` from the ground at the sun of `sky`: at its disc, and at what a surface glints from. */
export function aimAtSun(direction: Vector3, { elevation, azimuth }: ProceduralSky): void {
  // It is measured from the horizon, where three's angle is from straight up.
  direction.setFromSphericalCoords(1, Math.PI / 2 - elevation, azimuth);
}

/**
 * Everything of the analytic sky that is one number on each side.
 *
 * Four settings are not: `elevation` and `azimuth` are two halves of one
 * `sunPosition`, `sunDisc` is a boolean here and a float there, and `intensity`
 * is no uniform of three's.
 */
type SkyUniformKey = Exclude<keyof ProceduralSky, 'kind' | 'elevation' | 'azimuth' | 'sunDisc' | 'intensity'>;

/**
 * Where each setting lands on the mesh, checked against every one of them: a
 * setting with nowhere to go is a compile error here rather than a slider that
 * quietly does nothing.
 *
 * Each entry says its key a second time, and the check holds it to the first. It
 * is what lets the loop that applies them read `settings[key]` with no cast:
 * `Object.entries` would widen the key to `string`.
 */
const UNIFORM_OF = {
  turbidity: { key: 'turbidity', uniform: (sky) => sky.turbidity },
  rayleigh: { key: 'rayleigh', uniform: (sky) => sky.rayleigh },
  mieCoefficient: { key: 'mieCoefficient', uniform: (sky) => sky.mieCoefficient },
  mieDirectionalG: { key: 'mieDirectionalG', uniform: (sky) => sky.mieDirectionalG },
  cloudCoverage: { key: 'cloudCoverage', uniform: (sky) => sky.cloudCoverage },
  cloudDensity: { key: 'cloudDensity', uniform: (sky) => sky.cloudDensity },
  cloudScale: { key: 'cloudScale', uniform: (sky) => sky.cloudScale },
  cloudElevation: { key: 'cloudElevation', uniform: (sky) => sky.cloudElevation },
  cloudSpeed: { key: 'cloudSpeed', uniform: (sky) => sky.cloudSpeed },
} satisfies { [K in SkyUniformKey]: { key: K; uniform: (sky: SkyMesh) => { value: number } } };

/** The table as a list, read once here: a sky that a script moves is written at every frame. */
const UNIFORMS = Object.values(UNIFORM_OF);

/**
 * The analytic sky, drawn rather than captured because its clouds move: the
 * fragment shader offsets them by `time * cloudSpeed`, and no snapshot can show
 * that.
 */
export class ProceduralDome implements Disposable {
  private readonly intensity = uniform(1);
  readonly mesh = new SkyMesh();

  constructor() {
    drawBehind(this);
    // The whole vector, alpha included, which an opaque material discards:
    // three declares `colorNode` as a union of five node widths, and `mul` is
    // what they all share.
    const { material } = this.mesh;
    if (material.colorNode !== null) material.colorNode = nodeObject(material.colorNode).mul(this.intensity);
  }

  show(sky: ProceduralSky): void {
    const { mesh } = this;
    for (const { key, uniform } of UNIFORMS) uniform(mesh).value = sky[key];
    mesh.showSunDisc.value = sky.sunDisc ? 1 : 0;
    aimAtSun(mesh.sunPosition.value, sky);
    this.intensity.value = sky.intensity;
  }

  dispose(): void {
    free(this.mesh);
  }
}

function free(mesh: Mesh<BufferGeometry, NodeMaterial>): void {
  mesh.removeFromParent();
  mesh.geometry.dispose();
  mesh.material.dispose();
}
