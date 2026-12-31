import {
  createEmptyScene,
  assertDefined,
  createEntity,
  fixedId,
  type ComponentDoc,
  type Schema,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { sceneWith } from '../../core/test/fixtures';
import { derivedPane } from '../src/inspector/derivePane';
import { extendPane, isSeparator, type FieldSpec, type PaneRow } from '../src/inspector/fields';
import { captureConsole, testServices } from './services';

const services = testServices();

/*
 * A pane derived from a schema, whatever its fields hold: a row per leaf, an
 * object's rows under its condition, a union's selector and the rows of the
 * variant a component holds, nothing for data shaped elsewhere. What
 * derivation cannot say, a type's editor part adds: rows drawn in place of a
 * field's own, entries after a field's last row, a key of its own.
 *
 * The schemas are written here, and read the fields a registered type's
 * components hold — a beacon's, a relay's — so that a condition or a variant is
 * asked of the data the Inspector would hand it.
 */

/** A row's data, without its functions: what JSON keeps. */
function written(entries: readonly PaneRow[]): unknown {
  return JSON.parse(JSON.stringify(entries));
}

/** The labels of the rows a component shows, a rule as `—`. */
function shown(entries: readonly PaneRow[], component: ComponentDoc): string[] {
  return entries.flatMap((entry) => {
    if (isSeparator(entry)) return ['—'];
    if (entry.visibleWhen && !entry.visibleWhen(component)) return [];
    return ['path' in entry ? entry.label : entry.title];
  });
}

/** The field row labelled `label`. */
function row(entries: readonly PaneRow[], label: string): FieldSpec {
  const found = entries.find((entry): entry is FieldSpec => 'path' in entry && entry.label === label);
  return assertDefined(found, `the row "${label}"`);
}

const beacon = (mode: samples.BeaconComponent['mode'], strength = 1): ComponentDoc => ({ ...samples.beaconType.create(), mode, strength });

describe('a leaf', () => {
  const leaves = {
    count: { type: 'number', label: 'Count', default: 1, min: 0, max: 10, step: 1 },
    angle: { type: 'number', label: 'Angle', default: 0, min: 0, max: 90, step: 1, unit: 'radians' },
    on: { type: 'boolean', label: 'On', default: true },
    title: { type: 'string', label: 'Title', default: '' },
    tint: { type: 'color', label: 'Tint', default: '#ffffff' },
    tiling: { type: 'vec2', label: 'Tiling', default: [1, 1], min: 0, step: 0.1 },
    aim: { type: 'vec3', label: 'Aim', default: [0, 1, 0] },
    turn: { type: 'vec3', label: 'Turn', default: [0, 0, 0], step: 1, unit: 'radians' },
    side: { type: 'enum', label: 'Side', default: 'front', options: [{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }] },
    tuning: { type: 'asset', label: 'Tuning', kind: 'sample.tuning', emptyLabel: 'Embedded' },
    body: { type: 'entity', label: 'Body', emptyLabel: 'World' },
    props: { type: 'custom', label: 'Properties', default: {}, decode: (value) => ({ ok: true, value }) },
    marks: { type: 'list', label: 'Marks', item: { type: 'string', label: 'Mark', default: '' }, default: [] },
  } as const satisfies Schema;
  const { entries } = derivedPane('sample.beacon', leaves, undefined, beacon('steady'), services);

  it('is a row each, with only what its kind declares, and none for data shaped elsewhere or a list', () => {
    expect(written(entries)).toEqual([
      { path: ['count'], label: 'Count', type: 'number', min: 0, max: 10, step: 1 },
      { path: ['angle'], label: 'Angle', type: 'number', min: 0, max: 90, step: 1 },
      { path: ['on'], label: 'On' },
      { path: ['title'], label: 'Title' },
      { path: ['tint'], label: 'Tint' },
      { path: ['tiling'], label: 'Tiling', type: 'vec2', min: 0, step: 0.1 },
      { path: ['aim'], label: 'Aim', type: 'vec3' },
      { path: ['turn'], label: 'Turn', type: 'vec3', step: 1 },
      { path: ['side'], label: 'Side', type: 'enum', options: [{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }] },
      { params: { view: 'asset', assetKind: 'sample.tuning', emptyLabel: 'Embedded' }, path: ['tuning'], label: 'Tuning' },
      { path: ['body'], label: 'Body', type: 'entity' },
    ]);
  });

  it('shows an angle in degrees, and stores what is typed in radians', () => {
    const angle = row(entries, 'Angle');
    const turn = row(entries, 'Turn');

    expect(angle.toModel?.(Math.PI / 2)).toBeCloseTo(90);
    expect(angle.fromModel?.(45)).toBeCloseTo(Math.PI / 4);
    expect(turn.toModel?.([Math.PI, 0, Math.PI / 2])).toEqual({ x: 180, y: 0, z: 90 });
    expect(turn.fromModel?.({ x: 90, y: 0, z: 0 })).toEqual([Math.PI / 2, 0, 0]);
  });

  it('offers the scene\'s entities by name, the empty choice under the name its field gives it', () => {
    const door = createEntity('Door');
    const body = row(entries, 'Body');

    expect(body.optionsProvider?.(sceneWith([door]))).toEqual({ World: '', Door: door.entity.id });
    expect(body.toModel?.(null)).toBe('');
    expect(body.fromModel?.('')).toBeNull();
    expect(body.fromModel?.(door.entity.id)).toBe(door.entity.id);
  });
});

describe('an object', () => {
  /** A beacon's own fields, and its lamp's, as a schema could say them. */
  const lit = {
    mode: { type: 'enum', label: 'Mode', default: 'steady', shown: false, options: [{ value: 'steady', label: 'Steady' }, { value: 'blinking', label: 'Blinking' }, { value: 'dimmed', label: 'Dimmed' }] },
    strength: { type: 'number', label: 'Strength', default: 1 },
    lamp: {
      type: 'object',
      label: 'Lamp',
      separatorBefore: true,
      shownWhen: { field: 'strength', notEquals: 0 },
      fields: {
        warmth: { type: 'number', label: 'Warmth', default: 0 },
        // `mode` is no field of the lamp: it is the beacon's, around it.
        rhythm: { type: 'number', label: 'Rhythm', default: 20, shownWhen: { field: 'mode', equals: 'blinking' } },
        focus: { type: 'number', label: 'Focus', default: 1, shownWhen: { field: 'mode', oneOf: ['steady', 'dimmed'] } },
      },
    },
  } as const satisfies Schema;
  const { entries } = derivedPane('sample.beacon', lit, undefined, beacon('steady'), services);

  it('gives its fields\' rows at their paths, a rule before the first', () => {
    expect(written(entries)).toEqual([
      { path: ['strength'], label: 'Strength', type: 'number' },
      { kind: 'separator' },
      { path: ['lamp', 'warmth'], label: 'Warmth', type: 'number' },
      { path: ['lamp', 'rhythm'], label: 'Rhythm', type: 'number' },
      { path: ['lamp', 'focus'], label: 'Focus', type: 'number' },
    ]);
  });

  it('shows each row under the object\'s condition and its own, read wherever the field sits', () => {
    expect(shown(entries, beacon('blinking'))).toEqual(['Strength', '—', 'Warmth', 'Rhythm']);
    expect(shown(entries, beacon('steady'))).toEqual(['Strength', '—', 'Warmth', 'Focus']);
    expect(shown(entries, beacon('steady', 0))).toEqual(['Strength', '—']);
  });

  it('draws none of its rows when it is not shown itself', () => {
    const hidden = { ...lit, lamp: { ...lit.lamp, shown: false } } satisfies Schema;
    const steady = beacon('steady');

    expect(shown(derivedPane('sample.beacon', hidden, undefined, steady, services).entries, steady)).toEqual(['Strength']);
  });
});

describe('a union', () => {
  /** How far a relay reaches, with fewer variants than the relay's own. */
  const reaching = {
    reach: {
      type: 'union',
      label: 'Reach',
      default: 'sphere',
      variants: {
        sphere: { label: 'Sphere', fields: { radius: { type: 'number', label: 'Radius', default: 1 } } },
        beam: {
          label: 'Beam',
          fields: {
            length: { type: 'number', label: 'Length', default: 10 },
            aim: { type: 'vec3', label: 'Aim', default: [0, 0, 1] },
          },
        },
      },
    },
    targetId: { type: 'entity', label: 'Target' },
  } as const satisfies Schema;
  const sphere = samples.relayType.create();
  const beam: ComponentDoc = { ...samples.relayType.create(), reach: samples.reachOf('beam') };

  it('is a selector of its variants, then the rows of the one the component holds', () => {
    expect(written(derivedPane('sample.relay', reaching, undefined, sphere, services).entries)).toEqual([
      { path: ['reach'], label: 'Reach', type: 'enum', options: [{ value: 'sphere', label: 'Sphere' }, { value: 'beam', label: 'Beam' }] },
      { path: ['reach', 'radius'], label: 'Radius', type: 'number' },
      { path: ['targetId'], label: 'Target', type: 'entity' },
    ]);
    expect(shown(derivedPane('sample.relay', reaching, undefined, beam, services).entries, beam)).toEqual([
      'Reach',
      'Length',
      'Aim',
      'Target',
    ]);
  });

  it('reads the kind, and writes the chosen variant whole at its defaults, as one value', () => {
    const selector = row(derivedPane('sample.relay', reaching, undefined, sphere, services).entries, 'Reach');

    expect(selector.toModel?.(samples.reachOf('sphere'))).toBe('sphere');
    expect(selector.fromModel?.('beam')).toEqual({ kind: 'beam', length: 10, aim: [0, 0, 1] });
  });

  it('keys the pane by its type and the variant held, so another variant is another list', () => {
    expect(derivedPane('sample.relay', reaching, undefined, sphere, services).key).toBe('sample.relay:sphere');
    expect(derivedPane('sample.relay', reaching, undefined, beam, services).key).toBe('sample.relay:beam');
    expect(derivedPane('sample.beacon', { on: { type: 'boolean', label: 'On', default: true } }, undefined, beacon('steady'), services).key).toBe('sample.beacon');
  });

  it('draws no selector when it is not shown, and still the rows of its variant', () => {
    const hidden = { ...reaching, reach: { ...reaching.reach, shown: false } } satisfies Schema;

    expect(shown(derivedPane('sample.relay', hidden, undefined, beam, services).entries, beam)).toEqual(['Length', 'Aim', 'Target']);
  });

  it('is derived once per variant: asked again, the same rows', () => {
    const rowsFor = (component: ComponentDoc) => derivedPane('sample.relay', reaching, undefined, component, services);

    expect(rowsFor(sphere)).toBe(rowsFor(samples.relayType.create()));
    expect(rowsFor(sphere)).not.toBe(rowsFor(beam));
  });
});

describe('a tunable field', () => {
  /*
   * Its rows stay enabled in Play and tune the running game: a union's
   * selector and its variant's rows, an object's rows, a leaf's own. A field
   * that does not say so is locked in Play, beside them.
   */
  const tuned = {
    reach: {
      type: 'union',
      label: 'Reach',
      default: 'sphere',
      tunable: true,
      variants: { sphere: { label: 'Sphere', fields: { radius: { type: 'number', label: 'Radius', default: 1 } } } },
    },
    tuning: {
      type: 'object',
      label: 'Tuning',
      tunable: true,
      fields: { gain: { type: 'number', label: 'Gain', default: 1 } },
    },
    tuningId: { type: 'asset', label: 'Shared tuning', kind: 'sample.tuning', tunable: true },
    targetId: { type: 'entity', label: 'Target' },
  } as const satisfies Schema;

  it('marks every row it gives, and no other', () => {
    const { entries } = derivedPane('sample.relay', tuned, undefined, samples.relayType.create(), services);

    expect(entries.flatMap((entry) => ('path' in entry ? [[entry.label, entry.tunable === true]] : []))).toEqual([
      ['Reach', true],
      ['Radius', true],
      ['Gain', true],
      ['Shared tuning', true],
      ['Target', false],
    ]);
  });
});

describe('a type\'s extension', () => {
  const plain = {
    reach: {
      type: 'union',
      label: 'Reach',
      default: 'sphere',
      variants: {
        sphere: { label: 'Sphere', fields: { radius: { type: 'number', label: 'Radius', default: 1 } } },
        beam: { label: 'Beam', fields: { length: { type: 'number', label: 'Length', default: 10 } } },
      },
    },
    targetId: { type: 'entity', label: 'Target' },
    tuning: {
      type: 'object',
      label: 'Tuning',
      fields: { gain: { type: 'number', label: 'Gain', default: 1 } },
    },
    tuningId: { type: 'asset', label: 'Shared tuning', kind: 'sample.tuning' },
  } as const satisfies Schema;
  const fit = { kind: 'action', title: 'Fit', run: () => undefined } as const;
  const save = { kind: 'action', title: 'Save as Asset…', run: () => undefined } as const;
  const beam: ComponentDoc = { ...samples.relayType.create(), reach: samples.reachOf('beam') };

  it('draws rows in place of a field\'s own, and puts entries after a field\'s last row', () => {
    const extension = extendPane('sample.relay', {
      drawers: { targetId: (target) => (target === null ? [] : [{ ...target, optionsProvider: () => ({ Nobody: '' }) }]) },
      after: { reach: [fit], tuning: [save] },
    });
    const { entries } = derivedPane('sample.relay', plain, extension, beam, services);

    expect(shown(entries, beam)).toEqual(['Reach', 'Length', 'Fit', 'Target', 'Gain', 'Save as Asset…', 'Shared tuning']);
    expect(row(entries, 'Target').optionsProvider?.(createEmptyScene())).toEqual({ Nobody: '' });
  });

  it('draws in place of a union\'s selector alone: the rows of its variant follow', () => {
    const extension = extendPane('sample.relay', {
      drawers: { reach: () => [{ path: ['reach'], label: 'Form' }] },
    });

    expect(shown(derivedPane('sample.relay', plain, extension, beam, services).entries, beam)).toEqual([
      'Form',
      'Length',
      'Target',
      'Gain',
      'Shared tuning',
    ]);
  });

  it('adds its own key', () => {
    const extension = extendPane('sample.relay', { paneKey: ({ targetId }) => (targetId === null ? 'alone' : 'aimed') });
    const aimed = { ...beam, targetId: fixedId('entity', 'mast') };

    expect(derivedPane('sample.relay', plain, extension, beam, services).key).toBe('sample.relay:beam:alone');
    expect(derivedPane('sample.relay', plain, extension, aimed, services).key).toBe('sample.relay:beam:aimed');
  });

  it('draws rows that tune as the field they stand for does', () => {
    const tuned = { ...plain, targetId: { ...plain.targetId, tunable: true } } satisfies Schema;
    const extension = extendPane('sample.relay', {
      drawers: { targetId: (target) => (target === null ? [] : [{ ...target, label: 'Target (drawn)' }, { path: ['targetId'], label: 'Target (new)' }]) },
      after: { targetId: [fit] },
    });
    const { entries } = derivedPane('sample.relay', tuned, extension, beam, services);

    expect(row(entries, 'Target (drawn)').tunable).toBe(true);
    expect(row(entries, 'Target (new)').tunable).toBe(true);
    expect(row(entries, 'Shared tuning').tunable).toBeUndefined();
  });

  it('leaves the pane its schema derives when its drawer or its key throws, said once', () => {
    const lines = captureConsole(services.console);
    const boom = (): never => {
      throw new Error('boom');
    };
    const drawn = extendPane('sample.relay', { drawers: { targetId: boom }, after: { reach: [fit] } });
    const keyed = extendPane('sample.relay', { paneKey: boom });
    const derived = shown(derivedPane('sample.relay', plain, undefined, beam, services).entries, beam);

    expect(shown(derivedPane('sample.relay', plain, drawn, beam, services).entries, beam)).toEqual(derived);
    expect(shown(derivedPane('sample.relay', plain, drawn, beam, services).entries, beam)).toEqual(derived);
    expect(derivedPane('sample.relay', plain, keyed, beam, services).key).toBe('sample.relay:beam');
    expect(lines()).toEqual([expect.stringContaining('The pane extension sample.relay threw')]);
  });

  it('is asked of its own type alone', () => {
    const extension = extendPane('sample.relay', { paneKey: () => 'mine' });

    expect(extension.paneKey?.(beacon('steady'), services)).toBe('');
    expect(extension.paneKey?.(beam, services)).toBe('mine');
  });
});
