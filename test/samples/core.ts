import {
  AssetImporter,
  combineDisposables,
  defineAssetKind,
  defineComponent,
  fixedId,
  type Component,
  type CoreRegistries,
  type Disposable,
  type Infer,
  type Schema,
} from '@three-studio/core';

/*
 * What a test of the kernel holds when all it needs is something to hold: a
 * component type and an asset kind, written as a module writes its own, with a
 * little of each thing the kernel reads of one. A kernel test that borrowed a
 * feature's types would have to follow them out of the kernel, and would fail
 * the day that feature changes its mind about its own fields.
 *
 * A test activates them after the kernel's, in registries of its own: these, then
 * `runtime.ts` where a world runs, `project.ts` where a project is open. Each
 * file is named after the package whose tests take it, and imports no more than
 * that package may. What a feature does with its types is its own tests' to hold.
 */

/** A signal's settings: a level, and what only its file says. */
const signalSettings = {
  level: { type: 'number', label: 'Level', default: 1, min: 0, max: 4, step: 0.1 },
  /** How many lines its file has, which `project.ts` reads; no one sets it. */
  lines: { type: 'number', label: 'Lines', default: 0, shown: false, fromFile: true },
} as const satisfies Schema;

type SignalSettings = { readonly kind: 'sample.signal' } & Infer<typeof signalSettings>;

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

declare module '@three-studio/core' {
  interface ComponentTypes {
    'sample.beacon': BeaconComponent;
  }
  interface AssetKinds {
    'sample.signal': SignalSettings;
  }
}

export const beaconType = defineComponent({
  id: 'sample.beacon',
  label: 'Beacon',
  order: 900,
  version: 1,
  schema: beaconSchema,
  runtime: true,
  addable: true,
});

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

export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(beaconType),
    registries.assetKinds.register(signalKind),
    registries.importers.register(new SignalImporter()),
  ]);
}
