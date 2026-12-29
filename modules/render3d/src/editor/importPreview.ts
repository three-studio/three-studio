import { formatCount, type AssetSettings } from '@three-studio/core';
import type { EditorServices, PreviewFacts, PreviewSource, PreviewSurface } from '@three-studio/editor';
import { disposeModel, holdModel, loadModelFromUrl } from '@three-studio/render3d/runtime';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  MathUtils,
  PerspectiveCamera,
  Scene,
  Vector3,
  type Object3D,
} from 'three/webgpu';

/** Slightly lighter than the panel, so a dark model still has an edge. */
const BACKDROP = 0x2a2a2a;

/**
 * A model, turned around in a scene of its own.
 *
 * A third view of the editor's one renderer, and not a renderer of its own. It
 * used to be a second one, and two `WebGPURenderer`s drawing inside a single
 * animation frame destroy and rebuild each other's output target every frame —
 * so the viewport counted the renderers on the page and stood down for as long
 * as this was open, which on screen read as the viewport freezing the moment the
 * import dialog appeared. See `EditorViewport.attachPreview`.
 *
 * One per **row**, not one per dialog: `ImportDialog` keys `<Preview>` on the
 * file id, so selecting another file unmounts this and builds a new one. That
 * used to be a WebGPU device created and destroyed per file browsed; it is now a
 * `Scene`, a camera and an `OrbitControls`, which is cheap enough that a
 * strategy per row stays the right shape.
 *
 * What it draws is the model *as the settings say it will be imported* — scaled,
 * turned upright, collision hulls dropped. That is the whole argument for a
 * preview: the numbers in the panel say 2746 units, and this says whether that
 * is a tree or a wall.
 *
 * It draws through the project's renderer, so its shadows, tone mapping and
 * exposure are the ones a build would use. Building its own with
 * `shadows: false` made this thumbnail a fourth way of projecting the same kind
 * of scene, diverging from the other three for no reason anyone chose.
 */
export class ModelPreview implements PreviewSurface {
  /** Has the window's viewport draw this no more. */
  private detach: (() => void) | null = null;
  private controls: OrbitControls | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(45, 1, 0.01, 10_000);
  /** The loaded file, untouched. Settings are applied to the pivot above it. */
  private readonly pivot = new Group();
  private model: Object3D | null = null;
  /** What gives the model back: the cache's hold of an imported one, else freeing the file read here. */
  private release: (() => void) | null = null;
  private disposed = false;

  async open(container: HTMLElement, source: PreviewSource, services: EditorServices): Promise<PreviewFacts | null> {
    // The one viewport of this window, created if the dock has not asked for it
    // yet. Nothing here needs it to be showing anything: a viewport with no
    // panel measures a zero box for the edit view and the game's canvas, and
    // sizes its surface to whatever else is asking, which is this.
    const viewport = await services.viewport.acquire();
    if (this.disposed) return null;

    this.scene.background = new Color(BACKDROP);
    this.scene.add(this.pivot);
    this.buildLights();

    // The canvas comes back from the attach because `OrbitControls` needs an
    // element, and the element belongs to the view rather than to this.
    const canvas = viewport.attachPreview(container, this.scene, this.camera, () =>
      this.controls?.update(),
    );
    this.detach = () => viewport.detachPreview(this.scene);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    // No panning: there is one object and it is centred. Panning off it and
    // having no way back is the fastest way to make a preview look broken.
    this.controls.enablePan = false;

    const loaded = await previewModel(source, services);
    if (loaded === null) return null;
    this.release = loaded.release;
    // Freed at once when the preview went away while the file was loading.
    if (this.disposed) {
      loaded.release();
      return null;
    }
    this.model = loaded.object;
    this.pivot.add(this.model);

    const measured = measure(this.model, loaded.animations);
    this.fit(measured.size);
    return modelFacts(measured);
  }

  update(settings: AssetSettings): void {
    const object = this.model;
    if (settings.kind !== 'model' || object === null) return;
    const model = settings;

    this.pivot.scale.setScalar(model.scale);
    // A quarter turn back about X, which is what "the file calls Z up" means
    // once it is in a Y-up scene.
    this.pivot.rotation.x = model.upAxis === 'z' ? -Math.PI / 2 : 0;

    if (model.format.kind === 'fbx') {
      const hide = model.format.collisionMeshes === 'ignore';
      object.traverse((child) => {
        if (isCollisionHull(child)) child.visible = !hide;
      });
    }
  }

  dispose(): void {
    this.disposed = true;
    // First, so that the frame loop has stopped asking this for a scene before
    // the geometry under it is taken apart.
    this.detach?.();
    this.detach = null;
    this.controls?.dispose();
    this.release?.();
    this.release = null;
  }

  private buildLights(): void {
    // Enough to read a shape by, and no more: this is a preview, not a render.
    this.scene.add(new HemisphereLight(0xffffff, 0x333344, 2.2));
    const key = new DirectionalLight(0xffffff, 2.4);
    key.position.set(3, 5, 4);
    this.scene.add(key);
  }

  /**
   * Frames the model whatever size it turns out to be.
   *
   * The bounding box is in the file's own units, so this has to work for a
   * 2746-unit tree and a 0.4-unit bolt alike — which is exactly why the camera
   * is placed from the box rather than from a constant.
   *
   * The aspect is not set here: the view is the viewport's, and it writes the
   * aspect from the panel's own box every time that box can have moved.
   */
  private fit(size: readonly [number, number, number]): void {
    const extent = Math.max(...size) || 1;
    const distance = (extent / 2) / Math.tan(MathUtils.degToRad(this.camera.fov / 2));

    const bounds = new Box3().setFromObject(this.pivot);
    const centre = bounds.getCenter(new Vector3());

    this.camera.near = extent / 1000;
    this.camera.far = extent * 100;
    this.camera.position.set(
      centre.x + distance * 0.9,
      centre.y + extent * 0.35,
      centre.z + distance * 1.2,
    );
    this.camera.updateProjectionMatrix();
    this.controls?.target.copy(centre);
    this.controls?.update();
  }
}

/**
 * The model a source names, and what gives it back.
 *
 * An imported asset is held through the project's cache: the Inspector's
 * preview of a model the scene draws shares its master rather than loading the
 * file a second time, and gives the hold back rather than freeing geometry the
 * scene still draws. Its clone is as imported — pruned, its materials replaced
 * when asked —, then stood back at scale one and upright, so that the draft's
 * scale and up axis apply to it as they do to a file not yet imported, and its
 * bounds are the file's own units, which Fit to 1 m divides by.
 *
 * A file not yet imported is read here and freed with its textures, which
 * freeing the geometries and materials alone left on the GPU: a file previewed
 * and cancelled kept every image it carried.
 */
export async function previewModel(
  source: PreviewSource,
  services: Pick<EditorServices, 'project'>,
): Promise<{ readonly object: Object3D; readonly animations: number; release(): void } | null> {
  if ('asset' in source) {
    const hold = holdModel(services.project.cache, source.asset.id, null);
    const object = await hold.object;
    if (object === null) {
      hold.dispose();
      return null;
    }
    object.scale.setScalar(1);
    object.rotation.set(0, 0, 0);
    return { object, animations: object.animations.length, release: () => hold.dispose() };
  }
  const loaded = await loadModelFromUrl(source.url);
  return { object: loaded.object, animations: loaded.animations.length, release: () => disposeModel(loaded.object) };
}

/** What opening the file found. */
export interface Measured {
  readonly meshes: number;
  readonly triangles: number;
  readonly materials: number;
  readonly animations: number;
  /** Bounding box, in the file's own units — which is the point of showing it. */
  readonly size: readonly [number, number, number];
}

/**
 * The counts, then the bounds and what the draft's scale makes of them; and Fit
 * to 1 m, which needs those bounds and so is the preview's to offer.
 */
export function modelFacts(measured: Measured): PreviewFacts {
  const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
  const counts = [
    plural(measured.meshes, 'mesh', 'meshes'),
    `${formatCount(measured.triangles)} tris`,
    plural(measured.materials, 'material'),
    ...(measured.animations > 0 ? [plural(measured.animations, 'animation')] : []),
  ].join(' · ');
  const extent = Math.max(...measured.size);
  return {
    describe: (settings) => {
      if (settings.kind !== 'model') return [counts];
      const scale = settings.scale;
      return [
        counts,
        `bounds ${measured.size.map(formatUnits).join(' × ')} → ${formatUnits(extent * scale)} m at ×${scale}`,
      ];
    },
    actions: [
      {
        label: 'Fit to 1 m',
        // The tallest dimension becomes one unit. Not a guess at the true size —
        // a starting point that puts an Unreal export in the same world as the
        // grid, from which a real number is a nudge away rather than a rebuild.
        apply: (settings) =>
          settings.kind === 'model' && Number.isFinite(extent) && extent > 0 ? { ...settings, scale: 1 / extent } : settings,
      },
    ],
  };
}

/** Unreal writes its collision hulls into the FBX under this prefix. */
function isCollisionHull(object: Object3D): boolean {
  return object.name.toUpperCase().startsWith('UCX_');
}

function measure(model: Object3D, animations: number): Measured {
  let meshes = 0;
  let triangles = 0;
  const materials = new Set<unknown>();

  model.traverse((child) => {
    // Whatever draws geometry, read by what it holds: a mesh, and a line or
    // points as well, as the count always has.
    if (!('geometry' in child) || !(child.geometry instanceof BufferGeometry)) return;
    meshes += 1;
    const index = child.geometry.getIndex();
    const position = child.geometry.getAttribute('position');
    triangles += Math.floor((index?.count ?? position?.count ?? 0) / 3);
    const drawn = 'material' in child ? child.material : undefined;
    for (const material of Array.isArray(drawn) ? drawn : drawn === undefined ? [] : [drawn]) materials.add(material);
  });

  const box = new Box3().setFromObject(model);
  const size = box.isEmpty() ? new Vector3() : box.getSize(new Vector3());

  return {
    meshes,
    triangles,
    materials: materials.size,
    animations,
    size: [size.x, size.y, size.z],
  };
}

/** Enough precision to tell 2746 from 27.46 without a wall of decimals. */
function formatUnits(value: number): string {
  if (value === 0) return '0';
  if (value >= 100) return `${Math.round(value)}`;
  if (value >= 1) return value.toFixed(1);
  return value.toPrecision(2);
}
