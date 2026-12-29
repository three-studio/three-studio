import {
  AssetImporter,
  checked,
  checks,
  combineDisposables,
  createEntity,
  defineAssetKind,
  defineComponent,
  entitiesWith,
  fixedId,
  isAncestorOf,
  recordDecoder,
  valueLibrary,
  variantFactory,
  type AssetId,
  type Check,
  type Component,
  type ComponentDoc,
  type CoreRegistries,
  type Disposable,
  type EntityId,
  type EntityTemplate,
  type Infer,
  type SceneDoc,
  type Schema,
  type Vec3,
} from '@three-studio/core';

/*
 * What a test of the kernel holds when all it needs is something to hold: five
 * component types, one that is drawn, one a scene is seen through, one with a
 * rule of every sort a type may declare, a kind whose assets are files, one
 * whose assets are documents and one whose assets ship as one file, written as
 * a module writes its own, with a little of each thing the kernel reads of one.
 * A kernel test that borrowed a feature's types would have to follow them out of
 * the kernel, and would fail the day that feature changes its mind about its own
 * fields.
 *
 * A test activates them after the kernel's, in registries of its own: these, then
 * `runtime.ts` where a world runs, `editor.ts` where a window shows them,
 * `project.ts` where a project is open. Each file is named after the package whose
 * tests take it, and imports no more than that package may. What a feature does
 * with its types is its own tests' to hold.
 */

/** A signal's settings: a level, and what only its file says. */
const signalSettings = {
  level: { type: 'number', label: 'Level', default: 1, min: 0, max: 4, step: 0.1 },
  /** How many lines its file has, which `project.ts` reads; no one sets it. */
  lines: { type: 'number', label: 'Lines', default: 0, shown: false, fromFile: true },
} as const satisfies Schema;

type SignalSettings = { readonly kind: 'sample.signal' } & Infer<typeof signalSettings>;

/** A box's fields: how large it is, its colour, and the image on its faces. */
const boxSchema = {
  size: { type: 'vec3', label: 'Size', default: [1, 1, 1], min: 0, step: 0.1 },
  color: { type: 'color', label: 'Color', default: '#ffffff' },
  imageId: { type: 'asset', label: 'Image', kind: 'texture' },
} as const satisfies Schema;

export type BoxComponent = Component<'sample.box', Infer<typeof boxSchema>>;

/** A beacon's fields: an asset, a bounded number the game tunes, one with no bound, an enum, and a field one of its values shows. */
const beaconSchema = {
  signalId: { type: 'asset', label: 'Signal', kind: 'sample.signal' },
  strength: { type: 'number', label: 'Strength', default: 1, min: 0, max: 1, step: 0.01, tunable: true },
  heading: { type: 'number', label: 'Heading', default: 0, step: 1 },
  mode: {
    type: 'enum',
    label: 'Mode',
    default: 'steady',
    options: [
      { value: 'steady', label: 'Steady' },
      { value: 'blinking', label: 'Blinking' },
    ],
  },
  period: { type: 'number', label: 'Period (s)', default: 1, min: 0.1, max: 60, step: 0.1, shownWhen: { field: 'mode', equals: 'blinking' } },
} as const satisfies Schema;

export type BeaconComponent = Component<'sample.beacon', Infer<typeof beaconSchema>>;

export type TuningSettings = { readonly kind: 'sample.tuning' };

/** A tuning's values: what an object of a relay is, its own or its asset's, and a file no scene names itself. */
const tuningValues = {
  gain: { type: 'number', label: 'Gain', default: 1, min: 0, max: 4, step: 0.1 },
  signalId: { type: 'asset', label: 'Signal', kind: 'sample.signal' },
} as const satisfies Schema;

/** How far a relay carries: a union, each variant with measures of its own. */
const reach = {
  type: 'union',
  label: 'Reach',
  default: 'sphere',
  variants: {
    sphere: { label: 'Sphere', fields: { radius: { type: 'number', label: 'Radius', default: 1, min: 0, step: 0.1 } } },
    beam: {
      label: 'Beam',
      fields: {
        length: { type: 'number', label: 'Length', default: 10, min: 0, step: 0.5 },
        aim: { type: 'vec3', label: 'Aim', default: [0, 0, 1], step: 0.1 },
      },
    },
    /** As far as another entity, wherever it is. */
    link: { label: 'Link', fields: { toId: { type: 'entity', label: 'To' } } },
    /** As far as what its entity draws. */
    drawing: { label: 'Drawing', fields: { margin: { type: 'number', label: 'Margin', default: 0, min: 0, step: 0.1 } } },
  },
} as const;

/** A relay's fields: an entity, a union, and an object an asset fills in place of its own, the last two tuning the game. */
const relaySchema = {
  targetId: { type: 'entity', label: 'Target' },
  reach: { ...reach, tunable: true },
  tuningId: { type: 'asset', label: 'Shared tuning', kind: 'sample.tuning', tunable: true },
  tuning: { type: 'object', label: 'Tuning', linkedBy: 'tuningId', fields: tuningValues, tunable: true },
} as const satisfies Schema;

export type RelayComponent = Component<'sample.relay', Infer<typeof relaySchema>>;
export type Reach = RelayComponent['reach'];

/** A reach of this kind, at its defaults. */
export const reachOf = variantFactory(reach);

/** What a program is handed under a name. */
export type ProgramValue = number | string | boolean | Vec3;

const programValue: Check<ProgramValue> = {
  expected: 'a number, a text, true or false, or three numbers',
  is: (value): value is ProgramValue =>
    checks.number.is(value) || checks.string.is(value) || checks.boolean.is(value) || checks.vec3.is(value),
  standIn: 0,
};

/** A runner's fields: a program, and what it hands it, by name. Only the program knows which of those texts name an asset or an entity. */
const runnerSchema = {
  programId: { type: 'asset', label: 'Program', kind: 'sample.program' },
  values: {
    type: 'custom',
    label: 'Values',
    default: {},
    decode: recordDecoder(checks.string, checked(programValue)),
    candidates: true,
    byName: true,
  },
} as const satisfies Schema;

export type RunnerComponent = Component<'sample.runner', Infer<typeof runnerSchema>>;

/** An eye's field, no asset among it: whether the view is its own before another's. */
const eyeSchema = {
  isMain: { type: 'boolean', label: 'Main', default: false },
} as const satisfies Schema;

export type EyeComponent = Component<'sample.eye', Infer<typeof eyeSchema>>;

declare module '@three-studio/core' {
  interface ComponentTypes {
    'sample.box': BoxComponent;
    'sample.beacon': BeaconComponent;
    'sample.relay': RelayComponent;
    'sample.runner': RunnerComponent;
    'sample.eye': EyeComponent;
  }
  interface AssetKinds {
    'sample.signal': SignalSettings;
    'sample.tuning': TuningSettings;
    'sample.program': ProgramSettings;
  }
}

export const boxType = defineComponent({
  id: 'sample.box',
  label: 'Box',
  order: 890,
  version: 1,
  schema: boxSchema,
  runtime: true,
  addable: true,
});

export const beaconType = defineComponent({
  id: 'sample.beacon',
  label: 'Beacon',
  order: 900,
  version: 1,
  schema: beaconSchema,
  runtime: true,
  addable: true,
});

export const relayType = defineComponent({
  id: 'sample.relay',
  label: 'Relay',
  order: 910,
  version: 1,
  schema: relaySchema,
  runtime: true,
  addable: true,
  // An entity may repeat its beacon several ways.
  multiple: true,
  // It repeats a beacon: its own entity's, or one under it, and then it brings none.
  requires: [{ type: 'sample.beacon', metElsewhere: beaconUnder }],
  createFor: createRelayFor,
  // One that reaches as far as its entity draws is nothing without the drawing.
  followsDrawing: (relay) => relay.reach.kind === 'drawing',
  // A signal louder than its default asks for one.
  comesWith: (settings) => settings.kind === 'sample.signal' && settings.level > 1,
});

export const runnerType = defineComponent({
  id: 'sample.runner',
  label: 'Runner',
  order: 920,
  version: 1,
  schema: runnerSchema,
  runtime: true,
  addable: true,
  // Each program runs on its own, and an entity may run several.
  multiple: true,
});

export const eyeType = defineComponent({
  id: 'sample.eye',
  label: 'Eye',
  order: 930,
  version: 1,
  schema: eyeSchema,
  runtime: true,
  addable: true,
});

/** Whether an entity under this one holds a beacon. */
function beaconUnder(scene: SceneDoc, entityId: EntityId): boolean {
  return entitiesWith(scene, 'sample.beacon').some((beacon) => isAncestorOf(scene, entityId, beacon));
}

/** A relay as loud as the beacon beside it. */
function createRelayFor(siblings: readonly ComponentDoc[]): RelayComponent {
  const relay = relayType.create();
  const beacon = siblings.find((sibling) => sibling.type === 'sample.beacon');
  return beacon?.type === 'sample.beacon' ? { ...relay, tuning: { ...relay.tuning, gain: beacon.strength } } : relay;
}

/** A kind each of whose assets is one file, loaded as it is: no copy, no companion, no document. */
export const signalKind = defineAssetKind({
  id: 'sample.signal',
  version: 1,
  label: 'Signal',
  plural: 'Signals',
  order: 900,
  settings: signalSettings,
});

class SignalImporter extends AssetImporter<SignalSettings> {
  readonly id = fixedId('importer', 'sample.signal');
  protected readonly definition = signalKind;
  readonly directory = 'signals';
  readonly extensions = ['signal'];
}

/** A library kind: each asset a document, whose own signal is followed from whatever links the document. */
export const tuningKind = defineAssetKind({
  id: 'sample.tuning',
  version: 1,
  label: 'Tuning',
  plural: 'Tunings',
  order: 910,
  settings: {},
  library: valueLibrary({ suffix: '.tuning.json', version: 1, key: 'tuning', values: tuningValues }),
});

class TuningImporter extends AssetImporter<TuningSettings> {
  readonly id = fixedId('importer', 'sample.tuning');
  protected readonly definition = tuningKind;
  readonly directory = 'tunings';
  readonly extensions = [];
  override readonly suffixes = ['.tuning.json'];
}

export type ProgramSettings = { readonly kind: 'sample.program' };

/** A kind whose assets ship as one file, made of them all, as a project's scripts do: `project.ts` makes it. */
export const programKind = defineAssetKind({
  id: 'sample.program',
  version: 1,
  label: 'Program',
  plural: 'Programs',
  order: 920,
  settings: {},
});

class ProgramImporter extends AssetImporter<ProgramSettings> {
  readonly id = fixedId('importer', 'sample.program');
  protected readonly definition = programKind;
  readonly directory = 'programs';
  readonly extensions = ['program'];
}

/** A tuning's values, as a document that names this signal. */
export const tuningOf = (signalId: AssetId | null): RelayComponent['tuning'] => ({ ...relayType.create().tuning, signalId });

/** An entity that holds a box alone, at the origin. */
export const boxEntity = (name = 'Box'): EntityTemplate => createEntity(name, [boxType.create()]);

/** An entity that holds a beacon alone. */
export const beaconEntity = (name = 'Beacon'): EntityTemplate => createEntity(name, [beaconType.create()]);

/** An entity that holds an eye alone, the scene's main one or not, at the origin. */
export const eyeEntity = (isMain = false): EntityTemplate => createEntity('Eye', [{ ...eyeType.create(), isMain }]);

/** An entity that holds a relay alone, placed here. */
export function relayAt(position: Vec3): EntityTemplate {
  const template = createEntity('Relay', [relayType.create()]);
  template.entity.transform.position = position;
  return template;
}

/** The runner and its program alone, for registries where a test's class runs and no other sample does. */
export function activateProgram(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(runnerType),
    registries.assetKinds.register(programKind),
    registries.importers.register(new ProgramImporter()),
  ]);
}

export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(boxType),
    registries.components.register(beaconType),
    registries.components.register(relayType),
    registries.components.register(eyeType),
    registries.assetKinds.register(signalKind),
    registries.importers.register(new SignalImporter()),
    registries.assetKinds.register(tuningKind),
    registries.importers.register(new TuningImporter()),
    activateProgram(registries),
  ]);
}
