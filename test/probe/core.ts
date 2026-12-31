import {
  AssetImporter,
  checked,
  checks,
  combineDisposables,
  createEntity,
  defineAssetKind,
  defineComponent,
  defineSetting,
  defineStarter,
  fixedId,
  missingScene,
  nullable,
  valueLibrary,
  type Component,
  type CoreRegistries,
  type Disposable,
  type Infer,
  type Schema,
  type SchemaField,
} from '@three-studio/core';

/*
 * The probe's core part, as a module writes it — against core's entry point
 * alone —: three settings of its own, in a category of its own, three asset kinds
 * with their importers, three component types and what every new scene starts
 * with, which the kernel reads, writes and shows without naming any of them.
 * `test/probe.test.ts` checks each.
 */

export const PROBE_CATEGORY = fixedId('settingsCategory', 'probe');

/** A number the view draws with a derived row, from its field alone. */
export const probeLevel = defineSetting({
  id: fixedId('setting', 'probe.level'),
  scope: 'project',
  category: PROBE_CATEGORY,
  field: { type: 'number', label: 'Level', default: 3, min: 0, max: 10, step: 1 },
});

/** A list, which has no derived row: the probe's editor part draws it — and throws on purpose. */
export const probeMarks = defineSetting({
  id: fixedId('setting', 'probe.marks'),
  scope: 'project',
  category: PROBE_CATEGORY,
  field: { type: 'list', label: 'Marks', item: { type: 'string', label: 'Mark', default: '' }, default: [] },
});

const rehearsalField = {
  type: 'custom',
  label: 'Rehearsal',
  shown: false,
  default: null,
  decode: checked(nullable(checks.sceneId)),
} as const satisfies SchemaField;

/** Names a scene, which the project may lose: it says so itself, to whoever checks the project. */
export const probeRehearsal = defineSetting({
  id: fixedId('setting', 'probe.rehearsal'),
  scope: 'project',
  category: PROBE_CATEGORY,
  field: rehearsalField,
  missing: (id, { scenes }) => (id === null ? [] : missingScene(scenes, id, 'as the one the probe rehearses')),
});

/** A note's settings: one number, whose row the Inspector and the import dialog derive, and one no one sets. */
const noteSettings = {
  level: { type: 'number', label: 'Level', default: 3, min: 0, max: 10, step: 1 },
  /** How many words its text has: only its file says, so the probe's backend part does. */
  words: { type: 'number', label: 'Words', default: 0, shown: false },
} as const satisfies Schema;

export type ProbeNoteSettings = { readonly kind: 'probe.note' } & Infer<typeof noteSettings>;

export type ProbeTapeSettings = { readonly kind: 'probe.tape' };

export type ProbeCueSettings = { readonly kind: 'probe.cue' };

/** What a note's document holds: its text, and the tape a sign that shows it says. */
const noteValues = {
  text: { type: 'string', label: 'Text', default: '' },
  tapeId: { type: 'asset', label: 'Tape', kind: 'probe.tape' },
} as const satisfies Schema;

const signSchema = {
  tapeId: { type: 'asset', label: 'Tape', kind: 'probe.tape' },
  noteId: { type: 'asset', label: 'Note', kind: 'probe.note' },
  cueId: { type: 'asset', label: 'Cue', kind: 'probe.cue' },
} as const satisfies Schema;

export type ProbeSign = Component<'probeSign', Infer<typeof signSchema>>;

/** A buoy's fields: its colour, and how thick a fog of that colour it brings, none at 0. */
const buoySchema = {
  color: { type: 'color', label: 'Colour', default: '#ff8800' },
  haze: { type: 'number', label: 'Haze', default: 0, min: 0, max: 1, step: 0.01 },
} as const satisfies Schema;

export type ProbeBuoy = Component<'probeBuoy', Infer<typeof buoySchema>>;

const duskSchema = {
  color: { type: 'color', label: 'Colour', default: '#ff4400' },
} as const satisfies Schema;

export type ProbeDusk = Component<'probeDusk', Infer<typeof duskSchema>>;

// Its lines of the asset kinds and of the component types, written where each is defined.
declare module '@three-studio/core' {
  interface AssetKinds {
    'probe.note': ProbeNoteSettings;
    'probe.tape': ProbeTapeSettings;
    'probe.cue': ProbeCueSettings;
  }
  interface ComponentTypes {
    probeSign: ProbeSign;
    probeBuoy: ProbeBuoy;
    probeDusk: ProbeDusk;
  }
}

/** A library kind of the probe's own: each note a document, its text a schema's value. */
export const probeNoteKind = defineAssetKind({
  id: 'probe.note',
  version: 1,
  label: 'Probe note',
  plural: 'Probe notes',
  order: 1000,
  settings: noteSettings,
  library: valueLibrary({ suffix: '.probe-note.json', version: 1, key: 'note', values: noteValues }),
});

/** Claims its double extension, which wins over the material importer's `.json`. */
export class ProbeNoteImporter extends AssetImporter<ProbeNoteSettings> {
  readonly id = fixedId('importer', 'probe.note');
  protected readonly definition = probeNoteKind;
  readonly directory = 'probe-notes';
  readonly extensions = [];
  override readonly suffixes = ['.probe-note.json'];
}

/**
 * A kind whose assets are files, which the probe's runtime part loads. Not the
 * note's: a library's assets ship as documents, and a build has no file of one.
 */
export const probeTapeKind = defineAssetKind({
  id: 'probe.tape',
  version: 1,
  label: 'Probe tape',
  plural: 'Probe tapes',
  order: 1010,
  settings: {},
});

export class ProbeTapeImporter extends AssetImporter<ProbeTapeSettings> {
  readonly id = fixedId('importer', 'probe.tape');
  protected readonly definition = probeTapeKind;
  readonly directory = 'probe-tapes';
  readonly extensions = ['tape'];
}

/** A kind whose assets ship as one file, made of them all by its backend part and read by its runtime part. */
export const probeCueKind = defineAssetKind({
  id: 'probe.cue',
  version: 1,
  label: 'Probe cue',
  plural: 'Probe cues',
  order: 1020,
  settings: {},
});

export class ProbeCueImporter extends AssetImporter<ProbeCueSettings> {
  readonly id = fixedId('importer', 'probe.cue');
  protected readonly definition = probeCueKind;
  readonly directory = 'probe-cues';
  readonly extensions = ['cue'];
}

/** A sign, which says its cue in a world, or its tape, or its note's. */
export const probeSignType = defineComponent({
  id: 'probeSign',
  label: 'Probe Sign',
  order: 1000,
  version: 1,
  schema: signSchema,
  runtime: true,
  addable: true,
});

/** A buoy, which draws, where a sign only speaks. */
export const probeBuoyType = defineComponent({
  id: 'probeBuoy',
  label: 'Probe Buoy',
  order: 1010,
  version: 1,
  schema: buoySchema,
  runtime: true,
  addable: true,
});

/** A colour behind everything: a scene draws one, however many it holds. */
export const probeDuskType = defineComponent({
  id: 'probeDusk',
  label: 'Probe Dusk',
  order: 1020,
  version: 1,
  schema: duskSchema,
  runtime: true,
  addable: true,
  onePerScene: true,
});

/** A dusk in every new scene. */
const probeStarter = defineStarter({
  id: fixedId('starter', 'probe'),
  order: 1000,
  scenes: 'every',
  entities: () => [createEntity('Dusk', [probeDuskType.create()])],
});

export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.settings.register(probeLevel),
    registries.settings.register(probeMarks),
    registries.settings.register(probeRehearsal),
    // Each kind before its importer, as the kernel's.
    registries.assetKinds.register(probeNoteKind),
    registries.importers.register(new ProbeNoteImporter()),
    registries.assetKinds.register(probeTapeKind),
    registries.importers.register(new ProbeTapeImporter()),
    registries.assetKinds.register(probeCueKind),
    registries.importers.register(new ProbeCueImporter()),
    registries.components.register(probeSignType),
    registries.components.register(probeBuoyType),
    registries.components.register(probeDuskType),
    registries.starters.register(probeStarter),
  ]);
}
