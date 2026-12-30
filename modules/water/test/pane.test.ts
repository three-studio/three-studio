import { createEntity } from '@three-studio/core';
import { createLight, createLightEntity } from '@three-studio/render3d/core';
import { waterType, type WaterComponent, type WaterSun } from '@three-studio/water/core';
import { describe, expect, it } from 'vitest';
import { nest, sceneWith } from '../../../packages/core/test/fixtures';
import { paneEntriesFor } from '../../../packages/editor/src/inspector/panes';
import { panesIn } from '../../../packages/editor/test/panes';
import { testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });
const { rows, shown, row, shape } = panesIn(registries, services);

/* The water's pane, derived, but for the dropdown its sun is chosen in. */

describe('the water\'s pane', () => {
  const custom: WaterComponent = { ...waterType.create(), sun: { kind: 'custom', direction: [0.70707, 0.70707, 0], color: '#ffffff' } };
  const lamp = createLightEntity('directional');
  const lit: WaterComponent = { ...waterType.create(), sun: { kind: 'light', entityId: lamp.entity.id } };

  it('is what was written by hand, its sun one dropdown and the rows of the sun it holds', () => {
    expect(rows(custom)).toEqual([
      { path: ['geometry', 'width'], label: 'Width', type: 'number', min: 0.01, step: 0.5 },
      { path: ['geometry', 'height'], label: 'Height', type: 'number', min: 0.01, step: 0.5 },
      { kind: 'separator' },
      { params: { view: 'asset', assetKind: 'texture' }, path: ['normalMapId'], label: 'Normal map' },
      { path: ['color'], label: 'Colour' },
      { path: ['opacity'], label: 'Opacity', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['size'], label: 'Ripple scale', type: 'number', min: 0.01, max: 20, step: 0.01 },
      { path: ['speed'], label: 'Speed', type: 'number', min: 0, max: 5, step: 0.05 },
      { path: ['direction'], label: 'Direction', type: 'number', min: 0, max: 360, step: 1 },
      { path: ['choppiness'], label: 'Choppiness', type: 'number', min: 0.1, max: 5, step: 0.05 },
      { path: ['distortionScale'], label: 'Distortion', type: 'number', min: 0, max: 100, step: 0.5 },
      { kind: 'separator' },
      { path: ['sun'], label: 'Sun' },
      { path: ['sun', 'direction'], label: 'Sun direction', type: 'vec3' },
      { path: ['sun', 'color'], label: 'Sun colour' },
      { kind: 'separator' },
      { path: ['resolutionScale'], label: 'Reflection quality', type: 'number', min: 0.1, max: 1, step: 0.05 },
      { path: ['side'], label: 'Side', type: 'enum', options: [{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }, { value: 'double', label: 'Double' }] },
      { path: ['fog'], label: 'Affected by fog' },
    ]);
  });

  const SURFACE = ['Width', 'Height', '—', 'Normal map', 'Colour', 'Opacity', 'Ripple scale', 'Speed', 'Direction', 'Choppiness', 'Distortion', '—', 'Sun'];
  const RENDER = ['—', 'Reflection quality', 'Side', 'Affected by fog'];

  it('shows the sun\'s own direction and colour for a custom sun alone, and keys the pane by the sun', () => {
    expect(shown(waterType.create())).toEqual([...SURFACE, ...RENDER]);
    expect(shown(lit)).toEqual([...SURFACE, ...RENDER]);
    expect(shown(custom)).toEqual([...SURFACE, 'Sun direction', 'Sun colour', ...RENDER]);
    expect([waterType.create(), lit, custom].map((water) => paneEntriesFor(registries, services, water).key)).toEqual([
      'water:sky',
      'water:light',
      'water:custom',
    ]);
  });

  it('offers the sky, the scene\'s lights and a sun of its own in one dropdown, and writes the one chosen', () => {
    const sun = row(waterType.create(), 'sun');

    expect(sun.optionsProvider?.(sceneWith([lamp]))).toEqual({ 'Sky (scene sun)': 'sky', 'Directional Light': lamp.entity.id, Custom: 'custom' });
    expect([waterType.create().sun, lit.sun, custom.sun].map((value) => sun.toModel?.(value))).toEqual([
      'sky',
      lamp.entity.id,
      'custom',
    ]);
    expect(sun.fromModel?.('sky')).toEqual({ kind: 'sky' });
    expect(sun.fromModel?.(lamp.entity.id)).toEqual({ kind: 'light', entityId: lamp.entity.id });
    // A sun of its own starts from its defaults, whatever it was before.
    expect(sun.fromModel?.('custom')).toEqual({ kind: 'custom', direction: [0.70707, 0.70707, 0], color: '#ffffff' });
  });

  it('tells apart two lights of one name, as two instances of a prefab hold them', () => {
    const [porch, yard] = [createEntity('Porch'), createEntity('Yard')];
    const [first, second] = [createEntity('Lamp', [createLight('point')]), createEntity('Lamp', [createLight('point')])];
    const scene = sceneWith([nest(porch, first), nest(yard, second), first, second]);

    expect(row(waterType.create(), 'sun').optionsProvider?.(scene)).toEqual({
      'Sky (scene sun)': 'sky',
      'Porch / Lamp': first.entity.id,
      'Yard / Lamp': second.entity.id,
      Custom: 'custom',
    });
  });

  it('shows its direction in degrees, and stores it in radians', () => {
    const direction = row(waterType.create(), 'direction');

    expect(direction.toModel?.(Math.PI)).toBeCloseTo(180);
    expect(direction.fromModel?.(90)).toBeCloseTo(Math.PI / 2);
  });

  it('changes shape when the sun becomes a custom one', () => {
    // Choosing a sun decides whether the two manual fields exist at all.
    const water = (sun: WaterSun): WaterComponent => ({ ...waterType.create(), sun });
    expect(shape(water({ kind: 'custom', direction: [0, 1, 0], color: '#ffffff' }))).not.toBe(shape(water({ kind: 'sky' })));
  });
});
