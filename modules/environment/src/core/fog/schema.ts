import type { Component, Infer, Schema } from '@three-studio/core';

/** The air between the camera and what it sees, as its fields. */
export const fogSchema = {
  color: { type: 'color', label: 'Colour', default: '#2b2f33', tunable: true },
  /*
   * Linear fog ramps between two distances and is easy to place exactly;
   * exponential has no far edge, which is what makes a horizon rather than a
   * wall.
   */
  falloff: {
    type: 'union',
    label: 'Falloff',
    default: 'linear',
    tunable: true,
    variants: {
      linear: {
        label: 'Linear',
        fields: {
          near: { type: 'number', label: 'Start', default: 30, min: 0, step: 1 },
          far: { type: 'number', label: 'End', default: 400, min: 0, step: 1 },
        },
      },
      exponential: {
        label: 'Exponential',
        fields: {
          /*
           * Exponential in effect as well as in name: 0.05 already closes the
           * horizon at about forty units, and Unity's 0.01 puts it around 200.
           * three's own default is 0.00025, which is invisible at the scale a
           * blockout is built at.
           */
          density: { type: 'number', label: 'Density', default: 0.01, min: 0, max: 0.2, step: 0.001 },
        },
      },
    },
  },
} as const satisfies Schema;

export type FogComponent = Component<'fog', Infer<typeof fogSchema>>;
