import { renderingForceWebGL, renderingMaxPixelRatio, withSetting, type BuildManifest, type SettingsValues } from '@three-studio/core';
import { devicesLaunchForceWebGL, devicesLaunchMaxPixelRatio } from '@three-studio/devices/core';

/**
 * The manifest a device is served: the launch's, with the launch options the
 * renderer reads written into its rendering settings.
 *
 * Applied as `build.json` is served rather than kept in the launch, so that an
 * option changed while devices run needs no new launch — no snapshot, no
 * compile, no scan: the devices restart and fetch it. And written where the
 * player reads any export's settings, so that neither it nor the runtime has a
 * notion of a device, or of options.
 *
 * Forcing WebGL2 only ever adds to what the project says: unticking it gives
 * the project's own choice back, which may force it too. Stats on screen are
 * the client's to draw, and never part of a build. Laid over the overrides by
 * handle, so a cap equal to the default leaves no key, as a Save would.
 */
export function applyLaunchOptions(manifest: BuildManifest, options: SettingsValues): BuildManifest {
  const forceWebGL = options.get(devicesLaunchForceWebGL);
  const cap = options.get(devicesLaunchMaxPixelRatio);
  if (!forceWebGL && cap === 'project') return manifest;
  let { settings } = manifest;
  if (forceWebGL) settings = withSetting(settings, renderingForceWebGL, true);
  if (cap !== 'project') settings = withSetting(settings, renderingMaxPixelRatio, Number(cap));
  return { ...manifest, settings };
}
