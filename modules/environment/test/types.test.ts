import { createEntity, decodeScene, findComponent, serializeScene, unwrap } from '@three-studio/core';
import { environmentLightType, fogType, skyType } from '@three-studio/environment/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';
import { falloff, lightSource, skySource, surrounding, type Around } from './scenes';

/* What surrounds a scene, as a file holds it. */

const registries = gameRegistries();

/** What a file of this entity gives back. */
function readBack(around: Around) {
  const outside = surrounding('Outside', around);
  const scene = unwrap(decodeScene(registries, serializeScene(registries, sceneWith([outside]))), 'Scene file');
  const { id } = outside.entity;
  return {
    sky: findComponent(scene, id, 'sky')?.source,
    light: findComponent(scene, id, 'environmentLight')?.source,
    fog: findComponent(scene, id, 'fog')?.falloff,
  };
}

describe('what surrounds a scene', () => {
  it('starts as a grey sky, the light of that sky, and a fog that begins past what is near', () => {
    expect([skyType, environmentLightType, fogType].map((type) => ({ ...type.create(), id: '' }))).toEqual([
      { id: '', type: 'sky', source: { kind: 'color', color: '#2b2f33' } },
      { id: '', type: 'environmentLight', intensity: 1, source: { kind: 'sky' } },
      { id: '', type: 'fog', color: '#2b2f33', falloff: { kind: 'linear', near: 30, far: 400 } },
    ]);
  });

  it('is at version 1', () => {
    expect([skyType, environmentLightType, fogType].map(({ version }) => version)).toEqual([1, 1, 1]);
  });

  it('comes back from a file equal, whatever its source', () => {
    for (const sky of [skySource('color'), skySource('image'), skySource('procedural')]) expect(readBack({ sky }).sky).toEqual(sky);
    for (const source of [lightSource('sky'), lightSource('image')]) expect(readBack({ light: { source } }).light).toEqual(source);
    for (const its of [falloff('linear'), falloff('exponential')]) expect(readBack({ fog: { falloff: its } }).fog).toEqual(its);
  });

  it('has a clear early morning for its analytic sky', () => {
    const { elevation, azimuth, ...others } = skySource('procedural');
    // As a person sets them: they are stored in radians.
    expect([elevation, azimuth].map((angle) => (angle * 180) / Math.PI)).toEqual([2, 180]);
    expect(others).toEqual({
      kind: 'procedural',
      intensity: 1,
      turbidity: 2,
      rayleigh: 1,
      mieCoefficient: 0.005,
      mieDirectionalG: 0.8,
      sunDisc: true,
      cloudCoverage: 0.4,
      cloudDensity: 0.4,
      cloudScale: 0.0002,
      cloudElevation: 0.5,
      cloudSpeed: 0.0001,
    });
  });

  it('refuses a source this build does not know, by its place in the file', () => {
    const outside = createEntity('Outside', [skyType.create()]);
    const file = JSON.parse(serializeScene(registries, sceneWith([outside])));
    const held = file.components.sky[outside.entity.id];
    const [id] = Object.keys(held);
    held[id ?? ''].source = { kind: 'starfield' };

    expect(() => unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file')).toThrow(
      `components.sky.${outside.entity.id}.${id}.source.kind: expected one of "color", "image", "procedural"`,
    );
  });
});
