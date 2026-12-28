import { createEnvironment } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { SCENE_SCHEMA, sceneSignature } from '../../../src/inspector/schema';

/*
 * The scene pane keeps its sections and its conditions, written by hand: the
 * environment is no component, and has no pane to derive. Each row's label,
 * range, options and unit are the environment schema's.
 */
describe('the scene pane', () => {
  it('reads its rows off the environment\'s schema, row for row what was written by hand', () => {
    expect(JSON.parse(JSON.stringify(SCENE_SCHEMA))).toEqual([
      { label: 'Scene', fields: [
        { on: 'scene', key: 'name', label: 'Name' },
      ] },
      { label: 'Background', fields: [
        { on: 'environment', key: 'backgroundMode', label: 'Mode', type: 'enum', options: [{ value: 'color', label: 'Colour' }, { value: 'texture', label: 'Texture' }, { value: 'sky', label: 'Sky' }] },
        { on: 'environment', key: 'background', label: 'Colour' },
        { on: 'environment', key: 'backgroundTexture', label: 'Texture', params: { view: 'asset', assetKind: 'texture' } },
        { on: 'environment', key: 'backgroundIntensity', label: 'Intensity', type: 'number', min: 0, max: 5, step: 0.01 },
        { on: 'environment', key: 'backgroundBlur', label: 'Blur', type: 'number', min: 0, max: 1, step: 0.01 },
      ] },
      { label: 'Environment', fields: [
        { on: 'environment', key: 'environmentMode', label: 'Source', type: 'enum', options: [{ value: 'none', label: 'None' }, { value: 'background', label: 'Background' }, { value: 'texture', label: 'Texture' }] },
        { on: 'environment', key: 'environmentTexture', label: 'Lighting', params: { view: 'asset', assetKind: 'texture' } },
        { on: 'environment', key: 'environmentIntensity', label: 'Intensity', type: 'number', min: 0, max: 5, step: 0.01 },
        { on: 'environment', key: 'rotation', label: 'Rotation', type: 'number', min: -180, max: 180, step: 1 },
      ] },
      { label: 'Sky', fields: [
        { on: 'sky', key: 'elevation', label: 'Sun Height', type: 'number', min: -10, max: 90, step: 0.1 },
        { on: 'sky', key: 'azimuth', label: 'Sun Angle', type: 'number', min: -180, max: 180, step: 1 },
        { on: 'sky', key: 'turbidity', label: 'Haze', type: 'number', min: 0, max: 20, step: 0.1 },
        { on: 'sky', key: 'rayleigh', label: 'Blue', type: 'number', min: 0, max: 4, step: 0.01 },
        { on: 'sky', key: 'mieCoefficient', label: 'Sun Glow', type: 'number', min: 0, max: 0.1, step: 0.001 },
        { on: 'sky', key: 'mieDirectionalG', label: 'Glow Focus', type: 'number', min: 0, max: 1, step: 0.01 },
        { on: 'sky', key: 'sunDisc', label: 'Sun Disc' },
        { on: 'sky', key: 'cloudCoverage', label: 'Cloud Cover', type: 'number', min: 0, max: 1, step: 0.01 },
        { on: 'sky', key: 'cloudDensity', label: 'Cloud Density', type: 'number', min: 0, max: 1, step: 0.01 },
        { on: 'sky', key: 'cloudScale', label: 'Cloud Scale', type: 'number', min: 1e-05, max: 0.001, step: 1e-05 },
        { on: 'sky', key: 'cloudElevation', label: 'Cloud Height', type: 'number', min: 0, max: 1, step: 0.01 },
        { on: 'sky', key: 'cloudSpeed', label: 'Cloud Drift', type: 'number', min: 0, max: 0.001, step: 1e-05 },
      ] },
      { label: 'Fog', fields: [
        { on: 'environment', key: 'fogEnabled', label: 'Enabled' },
        { on: 'environment', key: 'fogColor', label: 'Colour' },
        { on: 'environment', key: 'fogMode', label: 'Mode', type: 'enum', options: [{ value: 'linear', label: 'Linear' }, { value: 'exponential', label: 'Exponential' }] },
        { on: 'environment', key: 'fogNear', label: 'Start', type: 'number', min: 0, step: 1 },
        { on: 'environment', key: 'fogFar', label: 'End', type: 'number', min: 0, step: 1 },
        { on: 'environment', key: 'fogDensity', label: 'Density', type: 'number', min: 0, max: 0.2, step: 0.001 },
      ] },
    ]);
  });

  it('shows the rotation in degrees and stores it in radians', () => {
    const rotation = SCENE_SCHEMA.flatMap((section) => section.fields).find((field) => field.key === 'rotation');

    expect(rotation?.toModel?.(Math.PI)).toBeCloseTo(180);
    expect(rotation?.fromModel?.(90)).toBeCloseTo(Math.PI / 2);
  });

  it('keeps each condition it had, on the sections and the rows that had one', () => {
    const conditioned = SCENE_SCHEMA.map((section) => [
      section.label,
      section.visibleWhen !== undefined,
      section.fields.filter((field) => field.visibleWhen !== undefined).map((field) => field.key),
    ]);

    expect(conditioned).toEqual([
      ['Scene', true, []],
      ['Background', false, ['background', 'backgroundTexture', 'backgroundIntensity', 'backgroundBlur']],
      ['Environment', false, ['environmentTexture', 'environmentIntensity', 'rotation']],
      ['Sky', true, []],
      ['Fog', false, ['fogColor', 'fogMode', 'fogNear', 'fogFar', 'fogDensity']],
    ]);
  });
});

/* What decides whether the Inspector builds it again or merely refreshes it. */
describe('the shape of the scene pane', () => {
  it('gives the three background modes three signatures', () => {
    const modes = ['color', 'texture', 'sky'] as const;
    const signatures = modes.map((backgroundMode) =>
      sceneSignature({ ...createEnvironment(), backgroundMode }, false),
    );
    expect(new Set(signatures).size).toBe(modes.length);
  });

  it('gives a folder a bit of its own', () => {
    /*
     * `SCENE_SCHEMA`'s Sky section carries a `visibleWhen`, and `buildScene` has
     * always honoured it. The hand-written signature listed four environment
     * fields and never that predicate — which today is covered by luck, since
     * the predicate reads `backgroundMode` and so did the list. The next
     * section-level condition would not have been, and this is what makes that
     * a non-question: a section is measured like anything else, so the string is
     * one bit per entry with the sections among them.
     */
    const sections = SCENE_SCHEMA.length;
    const fields = SCENE_SCHEMA.reduce((total, section) => total + section.fields.length, 0);
    expect(sceneSignature(createEnvironment(), false)).toHaveLength(sections + fields);
  });

  it('leaves the scene name out while a prefab is open', () => {
    /*
     * In Prefab Mode the field named a scene that was not on screen, and
     * leaving it renamed that scene's file. Scene ▸ Rename Scene… does that,
     * after asking.
     */
    const section = SCENE_SCHEMA.find((candidate) => candidate.label === 'Scene');
    const environment = createEnvironment();

    expect(section?.visibleWhen?.({ environment, prefabOpen: true })).toBe(false);
    expect(section?.visibleWhen?.({ environment, prefabOpen: false })).toBe(true);
    // A shape of its own, or opening a prefab would only refresh the pane.
    expect(sceneSignature(environment, true)).not.toBe(sceneSignature(environment, false));
  });
});
