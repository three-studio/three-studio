import type { Component, Infer, Schema } from '@three-studio/core';

/**
 * The light all around a scene, as its fields: what every surface reflects and
 * is lit by, and the single biggest change to how a scene reads.
 */
export const environmentLightSchema = {
  intensity: { type: 'number', label: 'Intensity', default: 1, min: 0, max: 5, step: 0.01, tunable: true },
  source: {
    type: 'union',
    label: 'Source',
    default: 'sky',
    tunable: true,
    variants: {
      /* Whatever sky is drawn, turned with it: one with no sky lights nothing. */
      sky: { label: 'Sky', fields: {} },
      /* An image of its own: a small one that only lights, beside a large one that is seen. */
      image: {
        label: 'Image',
        fields: {
          assetId: { type: 'asset', label: 'Image', kind: 'texture' },
          rotation: { type: 'number', label: 'Rotation', default: 0, min: -180, max: 180, step: 1, unit: 'radians' },
        },
      },
    },
  },
} as const satisfies Schema;

export type EnvironmentLightComponent = Component<'environmentLight', Infer<typeof environmentLightSchema>>;
