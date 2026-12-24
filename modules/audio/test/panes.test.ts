import { audioListenerType, audioSourceType } from '@three-studio/audio/core';
import { assertDefined, type ComponentDoc } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { isSeparator, type FieldSpec } from '../../../packages/editor/src/inspector/fields';
import { paneEntriesFor } from '../../../packages/editor/src/inspector/panes';
import { testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

/*
 * The panes of a source and of an ear, derived from their fields, row for row
 * what each was when written by hand; and what a source's adds to its own, which
 * converts between what the document stores and what the control shows: a
 * converter that is wrong shows a field that reads correctly and writes nonsense.
 */

const registries = windowRegistries();
const services = testServices({ registries });

/** The rows a component's pane declares, without their functions, and without `tunable`: written by hand, that was the pane's `live`. */
function rows(component: ComponentDoc): unknown {
  const entries = paneEntriesFor(registries, services, component).entries;
  return JSON.parse(JSON.stringify(entries, (key: string, value: unknown) => (key === 'tunable' ? undefined : value)));
}

/** The labels of the rows a component shows, a rule as `—`. */
function shown(component: ComponentDoc): string[] {
  return paneEntriesFor(registries, services, component).entries.flatMap((entry) => {
    if (isSeparator(entry)) return ['—'];
    if (entry.visibleWhen && !entry.visibleWhen(component)) return [];
    return ['path' in entry ? entry.label : entry.title];
  });
}

/** The row of a new source's pane under this label. */
function field(label: string): FieldSpec {
  const found = paneEntriesFor(registries, services, audioSourceType.create()).entries.find(
    (entry): entry is FieldSpec => 'path' in entry && entry.label === label,
  );
  return assertDefined(found, `the row ${label}`);
}

describe('the audio listener\'s pane', () => {
  it('is what was written by hand', () => {
    expect(rows(audioListenerType.create())).toEqual([
      { path: ['masterVolume'], label: 'Master volume', type: 'number', min: 0, max: 1, step: 0.01 },
    ]);
  });
});

describe('the audio source\'s pane', () => {
  const POSITIONAL = ['Falloff', 'Full volume within', 'Max distance', 'Rolloff', 'Cone inner', 'Cone outer', 'Outside cone'];
  const ALWAYS = [
    'Clip',
    '▶  Play',
    '▌▌  Pause',
    '■  Stop',
    '—',
    'Volume',
    'Pitch',
    'Detune',
    'Mute',
    'Loop',
    'Play on start',
    '—',
    'Start offset',
    'Delay',
    'Fade in',
    'Fade out',
    'Priority',
    '—',
    'Bus',
    '—',
    'Spatialize',
    '2D  ↔  3D',
  ];

  it('is what was written by hand, its blend a switch and a dial onto the one field', () => {
    expect(rows(audioSourceType.create())).toEqual([
      { params: { view: 'asset', assetKind: 'audio' }, path: ['assetId'], label: 'Clip' },
      { kind: 'action', label: 'Preview', title: '▶  Play' },
      { kind: 'action', title: '▌▌  Pause' },
      { kind: 'action', title: '■  Stop' },
      { kind: 'separator' },
      { path: ['volume'], label: 'Volume', type: 'number', min: 0, max: 2, step: 0.01 },
      { path: ['pitch'], label: 'Pitch', type: 'number', min: 0.1, max: 4, step: 0.01 },
      { path: ['detune'], label: 'Detune', type: 'number', min: -1200, max: 1200, step: 1 },
      { path: ['mute'], label: 'Mute' },
      { path: ['loop'], label: 'Loop' },
      { path: ['playOnStart'], label: 'Play on start' },
      { kind: 'separator' },
      { path: ['startOffset'], label: 'Start offset', type: 'number', min: 0, step: 0.01 },
      { path: ['delay'], label: 'Delay', type: 'number', min: 0, step: 0.01 },
      { path: ['fadeIn'], label: 'Fade in', type: 'number', min: 0, max: 30, step: 0.01 },
      { path: ['fadeOut'], label: 'Fade out', type: 'number', min: 0, max: 30, step: 0.01 },
      { path: ['priority'], label: 'Priority', type: 'number', min: 0, max: 256, step: 1 },
      { kind: 'separator' },
      {
        path: ['bus'],
        label: 'Bus',
        type: 'enum',
        options: [
          { value: 'master', label: 'Master' },
          { value: 'music', label: 'Music' },
          { value: 'sfx', label: 'SFX' },
          { value: 'ui', label: 'UI' },
          { value: 'ambience', label: 'Ambience' },
        ],
      },
      { kind: 'separator' },
      { path: ['spatialBlend'], label: 'Spatialize' },
      { path: ['spatialBlend'], label: '2D  ↔  3D', type: 'number', min: 0, max: 1, step: 0.01 },
      {
        path: ['distanceModel'],
        label: 'Falloff',
        type: 'enum',
        options: [
          { value: 'inverse', label: 'Inverse' },
          { value: 'linear', label: 'Linear' },
          { value: 'exponential', label: 'Exponential' },
        ],
      },
      { path: ['refDistance'], label: 'Full volume within', type: 'number', min: 0.1, max: 100, step: 0.1 },
      { path: ['maxDistance'], label: 'Max distance', type: 'number', min: 1, max: 2000, step: 1 },
      { path: ['rolloffFactor'], label: 'Rolloff', type: 'number', min: 0, max: 10, step: 0.1 },
      { path: ['coneInnerAngle'], label: 'Cone inner', type: 'number', min: 0, max: 360, step: 1 },
      { path: ['coneOuterAngle'], label: 'Cone outer', type: 'number', min: 0, max: 360, step: 1 },
      { path: ['coneOuterGain'], label: 'Outside cone', type: 'number', min: 0, max: 1, step: 0.01 },
    ]);
  });

  it('shows the falloff for a source that is any part positional', () => {
    expect(shown(audioSourceType.create())).toEqual([...ALWAYS, ...POSITIONAL]);
    expect(shown({ ...audioSourceType.create(), spatialBlend: 0 })).toEqual(ALWAYS);
    expect(shown({ ...audioSourceType.create(), spatialBlend: 0.3 })).toEqual([...ALWAYS, ...POSITIONAL]);
  });
});

describe('a source’s blend, a switch above a dial', () => {
  it('shows Spatialize ticked for anything that is not fully flat', () => {
    const { toModel } = field('Spatialize');
    expect(toModel?.(0)).toBe(false);
    expect(toModel?.(0.6)).toBe(true);
    expect(toModel?.(1)).toBe(true);
  });

  it('writes the two ends of the dial, and nothing in between', () => {
    const { fromModel } = field('Spatialize');
    expect(fromModel?.(true)).toBe(1);
    expect(fromModel?.(false)).toBe(0);
  });

  it('starts a new source spatialized, which is what the switch will show', () => {
    // The default is `1`, and the switch has to agree with it or a source added
    // from the Add menu reads as flat in a pane that is about to prove it is not.
    const { toModel } = field('Spatialize');
    expect(toModel?.(audioSourceType.create().spatialBlend)).toBe(true);
  });

  it('leaves the dial always reachable, so a blend can be dialled back up', () => {
    // The falloff rows are conditional; this one must not be, or unticking the
    // switch would take away the only control that can undo it by degrees.
    expect(field('2D  ↔  3D').visibleWhen).toBeUndefined();
  });
});
