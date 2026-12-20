import { checked, checks, nullable } from '../decoded';
import { fixedId } from '../ids';
import { PHYSICS_CATEGORY, PROJECT_CATEGORY, RENDERING_CATEGORY } from '../settings/categories';
import { defineSetting, type Setting } from '../settings/setting';
import { collisionLayerField, createDefaultLayer, layerNamesProblem, layerTableProblem } from './layers';

/*
 * The project's settings the runtime reads: what a build, a device and Play
 * all answer the same way, read from `project.json` by everyone who opens it.
 *
 * A number offered as a fixed set — the shadow map's size, the physics rate —
 * is an enum of strings its reader converts: the schema has no number field
 * that offers only some values.
 */

/**
 * Shown while another scene loads, by id; `null` swaps straight over.
 *
 * A scene rather than a built-in overlay, because everything else is one: the
 * bar, the logo and the Press Start are authored in the editor with the same
 * tools as a level. It loads first and the target loads behind it — the
 * classic Unity arrangement, which needs no additive loading at all.
 */
export const scenesLoading = defineSetting({
  id: fixedId('setting', 'scenes.loading'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  section: 'Scenes',
  hint: 'Shown while another scene loads. It loads first, and the target loads behind it.',
  // A scene is no field kind: its row is the Project page's drawer.
  field: { type: 'custom', label: 'Loading scene', default: null, decode: checked(nullable(checks.sceneId)) },
});

/**
 * Forces the WebGL2 backend. `WebGPURenderer` falls back on its own when
 * WebGPU is missing; forcing it is how you find out whether a rendering bug
 * belongs to the backend or to us.
 */
export const renderingForceWebGL = defineSetting({
  id: fixedId('setting', 'rendering.forceWebGL'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Applies on restart.',
  field: { type: 'boolean', label: 'Force WebGL', default: false },
});

export const renderingAntialias = defineSetting({
  id: fixedId('setting', 'rendering.antialias'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Applies on restart.',
  field: { type: 'boolean', label: 'Antialiasing', default: true },
});

export const renderingShadows = defineSetting({
  id: fixedId('setting', 'rendering.shadows'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  field: { type: 'boolean', label: 'Shadows', default: true },
});

/** Per light. Square, powers of two; 4096 is four times the memory of 2048. */
export const renderingShadowMapSize = defineSetting({
  id: fixedId('setting', 'rendering.shadowMapSize'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Per light. 4096 is four times the memory of 2048.',
  field: {
    type: 'enum',
    label: 'Shadow map size',
    default: '2048',
    options: [
      { value: '512', label: '512 × 512' },
      { value: '1024', label: '1024 × 1024' },
      { value: '2048', label: '2048 × 2048' },
      { value: '4096', label: '4096 × 4096' },
    ],
  },
});

/** Cap on `devicePixelRatio`. The cheapest knob there is on a retina display. */
export const renderingMaxPixelRatio = defineSetting({
  id: fixedId('setting', 'rendering.maxPixelRatio'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'The cheapest performance knob on a retina display.',
  field: { type: 'number', label: 'Max pixel ratio', default: 2, min: 1, max: 3, step: 0.5 },
});

/** `toneMappingExposure`. */
export const renderingExposure = defineSetting({
  id: fixedId('setting', 'rendering.exposure'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  field: { type: 'number', label: 'Exposure', default: 1, min: 0, max: 4, step: 0.05 },
});

/**
 * Draw what a scene holds still as one `BatchedMesh` per material.
 *
 * A project setting rather than a flag each view sets for itself: the editor
 * viewport and the running game have to answer this the same way. They used to
 * hold two defaults instead, and agreed by accident. Worth agreeing about,
 * because a batch is not only a draw call saved: it gives up whole-object
 * frustum culling, sorting, and per-instance culling as soon as anything casts
 * a shadow — see `MeshBatcher`. A viewport that batches while the game does not
 * shows something the game will not do.
 */
export const renderingBatching = defineSetting({
  id: fixedId('setting', 'rendering.batching'),
  scope: 'project',
  category: RENDERING_CATEGORY,
  hint: 'Draws what stays still as one mesh per material.',
  field: { type: 'boolean', label: 'Batching', default: true },
});

export const physicsGravity = defineSetting({
  id: fixedId('setting', 'physics.gravity'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Simulation',
  hint: 'Metres per second squared.',
  field: { type: 'vec3', label: 'Gravity', default: [0, -9.81, 0] },
});

/**
 * Physics steps per second. Faster is more stable and more expensive, and it
 * is not the frame rate — the solver runs at this rate whatever the display does.
 */
export const physicsFixedRate = defineSetting({
  id: fixedId('setting', 'physics.fixedRate'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Simulation',
  hint: 'Solver steps per second. Not the frame rate — the solver runs at this rate whatever the display does.',
  field: {
    type: 'enum',
    label: 'Fixed rate',
    default: '60',
    options: [
      { value: '30', label: '30 Hz' },
      { value: '50', label: '50 Hz' },
      { value: '60', label: '60 Hz' },
      { value: '120', label: '120 Hz' },
    ],
  },
});

/**
 * Ceiling on steps per frame. Without one, a frame that took a second asks for
 * sixty steps, which takes longer than a second, and the simulation never
 * catches up.
 */
export const physicsMaxSubsteps = defineSetting({
  id: fixedId('setting', 'physics.maxSubsteps'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Simulation',
  hint: 'Ceiling per frame. Without one, a slow frame asks for more steps than fit in the next.',
  field: { type: 'number', label: 'Max substeps', default: 5, min: 1, max: 20, step: 1 },
});

/**
 * Collision layers, in the order the matrix shows them: Default first, sixteen
 * at most. A collider names one by id, and two colliders meet when their
 * layers touch (`layersTouch`).
 */
export const physicsLayers = defineSetting({
  id: fixedId('setting', 'physics.layers'),
  scope: 'project',
  category: PHYSICS_CATEGORY,
  section: 'Collision',
  hint: 'Every Collider starts on Default. Removing a layer puts its Colliders on Default.',
  field: { type: 'list', label: 'Layers', item: collisionLayerField, default: [createDefaultLayer()] },
  problem: (layers) => layerTableProblem(layers) ?? layerNamesProblem(layers),
});

/** Seconds per physics step, from `physics.fixedRate`: what the world's clock and Rapier step by. */
export function fixedStepOf(rate: (typeof physicsFixedRate)['default']): number {
  return 1 / Number(rate);
}

/** The project settings the kernel registers, in the order their pages show them. */
export const PROJECT_SETTINGS: readonly Setting<unknown>[] = [
  scenesLoading,
  renderingForceWebGL,
  renderingAntialias,
  renderingMaxPixelRatio,
  renderingShadows,
  renderingShadowMapSize,
  renderingExposure,
  renderingBatching,
  physicsGravity,
  physicsFixedRate,
  physicsMaxSubsteps,
  physicsLayers,
];
