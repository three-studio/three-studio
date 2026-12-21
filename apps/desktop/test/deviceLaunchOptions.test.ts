import {
  BUILD_FORMAT_VERSION,
  devicesLaunchForceWebGL,
  devicesLaunchMaxPixelRatio,
  devicesLaunchStats,
  fixedId,
  type BuildManifest,
  type SettingsValues,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { settingsWith } from '../../../packages/core/test/fixtures';
import { applyLaunchOptions } from '../src/main/devices/launchOptions';

/*
 * The launch options a device's renderer reads, applied to the manifest as it
 * is served: the player reads them as it reads any export's, and neither it
 * nor the runtime ever learns that a device asked.
 */

function manifest(overrides: Partial<BuildManifest> = {}): BuildManifest {
  return {
    formatVersion: BUILD_FORMAT_VERSION,
    title: 'Races',
    settings: { 'rendering.exposure': 1.5 },
    scenes: [{ id: fixedId('scene', 'main'), name: 'Main', path: 'scenes/main.json' }],
    assets: {},
    materials: {},
    physicsMaterials: {},
    prefabs: {},
    textureEncodings: {},
    assetSettings: {},
    scripts: null,
    ...overrides,
  };
}

/** Three Studio's settings holding these launch options; a cap as the picker writes it. */
function options({ forceWebGL = false, maxPixelRatio = 'project', stats = false } = {}): SettingsValues {
  return settingsWith(
    [devicesLaunchForceWebGL, forceWebGL],
    [devicesLaunchMaxPixelRatio, maxPixelRatio],
    [devicesLaunchStats, stats],
  );
}

describe('the launch options, applied to a manifest', () => {
  it('leave the very same manifest when they change nothing the renderer reads', () => {
    const given = manifest();

    expect(applyLaunchOptions(given, options())).toBe(given);
    // Stats are drawn by the client, so a build never hears of them.
    expect(applyLaunchOptions(given, options({ stats: true }))).toBe(given);
  });

  it('force WebGL2 in the settings, on a copy, the project’s own kept', () => {
    const given = manifest();
    const before = structuredClone(given);

    const applied = applyLaunchOptions(given, options({ forceWebGL: true }));

    expect(applied.settings).toEqual({ 'rendering.exposure': 1.5, 'rendering.forceWebGL': true });
    expect(given).toEqual(before);
  });

  it('never take away what the project forces itself', () => {
    const forced = manifest({ settings: { 'rendering.forceWebGL': true } });

    const applied = applyLaunchOptions(forced, options({ maxPixelRatio: '1' }));

    expect(applied.settings['rendering.forceWebGL']).toBe(true);
  });

  it('cap the pixel ratio by handle, or keep the project’s', () => {
    expect(applyLaunchOptions(manifest(), options({ maxPixelRatio: '1' })).settings['rendering.maxPixelRatio']).toBe(1);
    // The default cap is no override, as a Save would write it.
    expect(applyLaunchOptions(manifest({ settings: { 'rendering.maxPixelRatio': 3 } }), options({ maxPixelRatio: '2' })).settings).toEqual({});
    expect(applyLaunchOptions(manifest({ settings: { 'rendering.maxPixelRatio': 3 } }), options({ forceWebGL: true })).settings).toEqual({
      'rendering.maxPixelRatio': 3,
      'rendering.forceWebGL': true,
    });
  });

  it('never write stats into a build', () => {
    const applied = applyLaunchOptions(manifest(), options({ forceWebGL: true, stats: true }));

    expect(JSON.stringify(applied)).not.toContain('stats');
  });
});
