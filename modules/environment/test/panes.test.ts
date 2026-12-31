import type { ComponentDoc } from '@three-studio/core';
import { environmentLightType, fogType, skyType, type SkySource } from '@three-studio/environment/core';
import { describe, expect, it } from 'vitest';
import { panesIn } from '../../../packages/editor/test/panes';
import { testServices } from '../../../packages/editor/test/services';
import { falloff, lightSource, skySource } from './scenes';
import { windowRegistries } from './windowRegistries';

/* The panes of what surrounds a scene, derived: each source shows its own settings, and no other's. */

const registries = windowRegistries();
const { rows, row, shape } = panesIn(registries, testServices({ registries }));

const skyOf = (source: SkySource): ComponentDoc => ({ ...skyType.create(), source });
const lightOf = (kind: 'sky' | 'image'): ComponentDoc => ({ ...environmentLightType.create(), source: lightSource(kind) });
const fogOf = (kind: 'linear' | 'exponential'): ComponentDoc => ({ ...fogType.create(), falloff: falloff(kind) });

describe('the pane of a sky', () => {
  const SOURCE = {
    path: ['source'],
    label: 'Source',
    type: 'enum',
    options: [{ value: 'color', label: 'Colour' }, { value: 'image', label: 'Image' }, { value: 'procedural', label: 'Procedural' }],
  };

  it('has a colour, an image’s settings, or those of the analytic sky, in the units and the ranges they are set in', () => {
    expect(rows(skyOf(skySource('color')))).toEqual([SOURCE, { path: ['source', 'color'], label: 'Colour' }]);
    expect(rows(skyOf(skySource('image')))).toEqual([
      SOURCE,
      { params: { view: 'asset', assetKind: 'texture' }, path: ['source', 'assetId'], label: 'Image' },
      { path: ['source', 'intensity'], label: 'Intensity', type: 'number', min: 0, max: 5, step: 0.01 },
      { path: ['source', 'blur'], label: 'Blur', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['source', 'rotation'], label: 'Rotation', type: 'number', min: -180, max: 180, step: 1 },
    ]);
    expect(rows(skyOf(skySource('procedural')))).toEqual([
      SOURCE,
      { path: ['source', 'intensity'], label: 'Intensity', type: 'number', min: 0, max: 5, step: 0.01 },
      { path: ['source', 'elevation'], label: 'Sun height', type: 'number', min: -10, max: 90, step: 0.1 },
      { path: ['source', 'azimuth'], label: 'Sun angle', type: 'number', min: -180, max: 180, step: 1 },
      { path: ['source', 'turbidity'], label: 'Haze', type: 'number', min: 0, max: 20, step: 0.1 },
      { path: ['source', 'rayleigh'], label: 'Blue', type: 'number', min: 0, max: 4, step: 0.01 },
      { path: ['source', 'mieCoefficient'], label: 'Sun glow', type: 'number', min: 0, max: 0.1, step: 0.001 },
      { path: ['source', 'mieDirectionalG'], label: 'Glow focus', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['source', 'sunDisc'], label: 'Sun disc' },
      { path: ['source', 'cloudCoverage'], label: 'Cloud cover', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['source', 'cloudDensity'], label: 'Cloud density', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['source', 'cloudScale'], label: 'Cloud scale', type: 'number', min: 1e-5, max: 0.001, step: 1e-5 },
      { path: ['source', 'cloudElevation'], label: 'Cloud height', type: 'number', min: 0, max: 1, step: 0.01 },
      { path: ['source', 'cloudSpeed'], label: 'Cloud drift', type: 'number', min: 0, max: 0.001, step: 1e-5 },
    ]);
  });

  it('shows its angles in degrees, and stores them in radians', () => {
    const turned = [
      row(skyOf(skySource('image')), 'source.rotation'),
      row(skyOf(skySource('procedural')), 'source.elevation'),
      row(skyOf(skySource('procedural')), 'source.azimuth'),
      row(lightOf('image'), 'source.rotation'),
    ];
    for (const { toModel, fromModel } of turned) {
      expect(toModel?.(Math.PI)).toBeCloseTo(180);
      expect(fromModel?.(90)).toBeCloseTo(Math.PI / 2);
    }
  });

  it('is built again for another source, and refreshed for another value', () => {
    const shapes = (['color', 'image', 'procedural'] as const).map((kind) => shape(skyOf(skySource(kind))));
    expect(new Set(shapes).size).toBe(3);
    expect(shape(skyOf({ ...skySource('image'), blur: 0.5 }))).toBe(shapes[1]);
  });
});

describe('the pane of an environment light', () => {
  const HEAD = [
    { path: ['intensity'], label: 'Intensity', type: 'number', min: 0, max: 5, step: 0.01 },
    { path: ['source'], label: 'Source', type: 'enum', options: [{ value: 'sky', label: 'Sky' }, { value: 'image', label: 'Image' }] },
  ];

  it('has the settings of an image of its own, and none for the sky’s', () => {
    expect(rows(lightOf('sky'))).toEqual(HEAD);
    expect(rows(lightOf('image'))).toEqual([
      ...HEAD,
      { params: { view: 'asset', assetKind: 'texture' }, path: ['source', 'assetId'], label: 'Image' },
      { path: ['source', 'rotation'], label: 'Rotation', type: 'number', min: -180, max: 180, step: 1 },
    ]);
  });
});

describe('the pane of a fog', () => {
  const HEAD = [
    { path: ['color'], label: 'Colour' },
    { path: ['falloff'], label: 'Falloff', type: 'enum', options: [{ value: 'linear', label: 'Linear' }, { value: 'exponential', label: 'Exponential' }] },
  ];

  it('has the two distances of a linear one, or the density of an exponential one', () => {
    expect(rows(fogOf('linear'))).toEqual([
      ...HEAD,
      { path: ['falloff', 'near'], label: 'Start', type: 'number', min: 0, step: 1 },
      { path: ['falloff', 'far'], label: 'End', type: 'number', min: 0, step: 1 },
    ]);
    expect(rows(fogOf('exponential'))).toEqual([
      ...HEAD,
      { path: ['falloff', 'density'], label: 'Density', type: 'number', min: 0, max: 0.2, step: 0.001 },
    ]);
  });
});

describe('all three', () => {
  it('are tuned in Play, whatever their source', () => {
    const { tunable } = panesIn(registries, testServices({ registries }));
    for (const component of [
      ...(['color', 'image', 'procedural'] as const).map((kind) => skyOf(skySource(kind))),
      ...(['sky', 'image'] as const).map(lightOf),
      ...(['linear', 'exponential'] as const).map(fogOf),
    ]) {
      const { rows: all, tunable: live } = tunable(component);
      expect(live, JSON.stringify(component)).toBe(all);
    }
  });
});
