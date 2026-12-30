import type { Component, Infer, Schema } from '@three-studio/core';

const degrees = (value: number): number => (value * Math.PI) / 180;

/**
 * What is behind a scene, as its fields. The order is the pane's.
 *
 * A source keeps nothing of the one before it: an image left behind is no
 * longer named, so it is neither held nor shipped.
 */
export const skySchema = {
  source: {
    type: 'union',
    label: 'Source',
    default: 'color',
    tunable: true,
    variants: {
      color: { label: 'Colour', fields: { color: { type: 'color', label: 'Colour', default: '#2b2f33' } } },
      /* An equirectangular image: an HDR, an EXR, a PNG or a JPEG. */
      image: {
        label: 'Image',
        fields: {
          assetId: { type: 'asset', label: 'Image', kind: 'texture' },
          /* Multiplies the image that is seen only. The light it casts has an intensity of its own. */
          intensity: { type: 'number', label: 'Intensity', default: 1, min: 0, max: 5, step: 0.01 },
          /*
           * How much of its detail is thrown away. Blurring the sky and leaving
           * the reflections sharp is the usual way to put a subject in front of
           * an image without it reading as a photograph behind it.
           */
          blur: { type: 'number', label: 'Blur', default: 0, min: 0, max: 1, step: 0.01 },
          /*
           * Turns the image and the light it casts together, about Y: a sky
           * facing one way and reflections facing another is a bug that reads as
           * a lighting mistake. Without it, only exporting the image again would
           * move its sun.
           */
          rotation: { type: 'number', label: 'Rotation', default: 0, min: -180, max: 180, step: 1, unit: 'radians' },
        },
      },
      /*
       * The Preetham daylight model, which three's `SkyMesh` implements, as
       * Unity's procedural skybox and Unreal's SkyAtmosphere do. It costs no
       * asset and can be pointed at an hour of the day, which no photograph can;
       * the price is that it is a clear-sky model, with no weather beyond its
       * layer of clouds. The defaults are three's own: a clear early morning.
       */
      procedural: {
        label: 'Procedural',
        fields: {
          intensity: { type: 'number', label: 'Intensity', default: 1, min: 0, max: 5, step: 0.01 },
          /* Above the horizon. Below zero is night. */
          elevation: { type: 'number', label: 'Sun height', default: degrees(2), min: -10, max: 90, step: 0.1, unit: 'radians' },
          /* Around it. It turns the sun, where `rotation` turns an image. */
          azimuth: { type: 'number', label: 'Sun angle', default: degrees(180), min: -180, max: 180, step: 1, unit: 'radians' },
          /* 2 is a clear day; above 10 reads as smog. */
          turbidity: { type: 'number', label: 'Haze', default: 2, min: 0, max: 20, step: 0.1 },
          /* How blue the sky is: the strength of the short-wavelength scattering. */
          rayleigh: { type: 'number', label: 'Blue', default: 1, min: 0, max: 4, step: 0.01 },
          /* Size of the glow around the sun, then how tightly it hugs it. */
          mieCoefficient: { type: 'number', label: 'Sun glow', default: 0.005, min: 0, max: 0.1, step: 0.001 },
          mieDirectionalG: { type: 'number', label: 'Glow focus', default: 0.8, min: 0, max: 1, step: 0.01 },
          /* In the sky that is seen only: the light it casts is captured without it. */
          sunDisc: { type: 'boolean', label: 'Sun disc', default: true },
          cloudCoverage: { type: 'number', label: 'Cloud cover', default: 0.4, min: 0, max: 1, step: 0.01 },
          cloudDensity: { type: 'number', label: 'Cloud density', default: 0.4, min: 0, max: 1, step: 0.01 },
          cloudScale: { type: 'number', label: 'Cloud scale', default: 0.0002, min: 0.00001, max: 0.001, step: 0.00001 },
          cloudElevation: { type: 'number', label: 'Cloud height', default: 0.5, min: 0, max: 1, step: 0.01 },
          /* A rate of the engine's clock, which a stopped view and a paused game hold still. */
          cloudSpeed: { type: 'number', label: 'Cloud drift', default: 0.0001, min: 0, max: 0.001, step: 0.00001 },
        },
      },
    },
  },
} as const satisfies Schema;

export type SkyComponent = Component<'sky', Infer<typeof skySchema>>;
export type SkySource = SkyComponent['source'];
export type ProceduralSky = Extract<SkySource, { kind: 'procedural' }>;
