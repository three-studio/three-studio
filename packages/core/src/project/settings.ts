import { checked, checks, nullable } from '../decoded';
import { fixedId } from '../ids';
import { PROJECT_CATEGORY, RENDERING_CATEGORY } from '../settings/categories';
import { defineSetting, type Setting } from '../settings/setting';
import type { SchemaField } from '../fieldSchema';
import { missingScene } from './schema';

/*
 * The project's settings the runtime reads: what a build, a device and Play
 * all answer the same way, read from `project.json` by everyone who opens it.
 *
 * A number offered as a fixed set — the fixed rate — is an enum of strings its
 * reader converts: the schema has no number field that offers only some values.
 */

/** A scene, by id: an item of a list of scenes. A scene is no field kind. */
const sceneIdField = { type: 'custom', label: 'Scene', default: null, decode: checked(checks.sceneId) } as const satisfies SchemaField;

/** A scene is no field kind: its row is the Project page's drawer. */
const loadingSceneField = {
  type: 'custom',
  label: 'Loading scene',
  default: null,
  decode: checked(nullable(checks.sceneId)),
} as const satisfies SchemaField;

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
  field: loadingSceneField,
  missing: (id, { scenes }) => (id === null ? [] : missingScene(scenes, id, 'as its loading scene')),
});

/**
 * Loaded beside every scene, in this order, and started before the first one: a
 * switch keeps them. What outlives a level — a HUD, a music manager, a director
 * — is authored once as a scene rather than copied into each level or written
 * as code that loads it.
 *
 * No `problem`: a project value a problem refuses refuses the project at open,
 * and nothing here deserves that. A scene listed twice loads once, and one the
 * project lacks is said where it is missed — at a start, at an export — as
 * `scenes.loading` and a profile's scenes tolerate one.
 */
export const scenesPersistent = defineSetting({
  id: fixedId('setting', 'scenes.persistent'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  section: 'Scenes',
  hint: 'Loaded beside every scene, in this order, and started before the first one. A switch keeps them.',
  field: { type: 'list', label: 'Persistent scenes', item: sceneIdField, default: [] },
  missing: (ids, { scenes }) => ids.flatMap((id) => missingScene(scenes, id, 'as a persistent scene')),
});

/**
 * Fixed steps per second, for everything that runs on them: a script's
 * `onFixedUpdate` and whatever simulates. Faster is more stable and more
 * expensive.
 *
 * The world's own, not physics': a game without physics steps too.
 */
export const simulationFixedRate = defineSetting({
  id: fixedId('setting', 'simulation.fixedRate'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  section: 'Simulation',
  hint: "Fixed steps per second, whatever the display does: what simulates and a script's onFixedUpdate run at this rate.",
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
export const simulationMaxSubsteps = defineSetting({
  id: fixedId('setting', 'simulation.maxSubsteps'),
  scope: 'project',
  category: PROJECT_CATEGORY,
  section: 'Simulation',
  hint: 'Ceiling per frame. Without one, a slow frame asks for more steps than fit in the next.',
  field: { type: 'number', label: 'Max substeps', default: 5, min: 1, max: 20, step: 1 },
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

/** Seconds per fixed step, from *Fixed rate*: what the world's clock and everything that simulates step by. */
export function fixedStepOf(rate: (typeof simulationFixedRate)['default']): number {
  return 1 / Number(rate);
}

/** The project settings the kernel registers, in the order their pages show them. */
export const PROJECT_SETTINGS: readonly Setting<unknown>[] = [
  scenesLoading,
  scenesPersistent,
  simulationFixedRate,
  simulationMaxSubsteps,
  renderingForceWebGL,
  renderingAntialias,
  renderingMaxPixelRatio,
  renderingShadows,
  renderingExposure,
];
