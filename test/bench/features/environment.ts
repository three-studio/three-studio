import type { Feature } from '../feature';

/** The analytic sky, seen and lighting: a scene's setting until it has entities of its own. */
export const environment: Feature = {
  id: 'environment',
  sources: [
    'node_modules/three/examples/jsm/objects/SkyMesh.js',
    'packages/core/src/scene/environment.ts',
    'packages/runtime/src/EnvironmentBinder.ts',
    'packages/runtime/src/environment/dome.ts',
    'packages/runtime/src/environment/equirectImage.ts',
    'packages/runtime/src/environment/radiance.ts',
  ],
  needs: [],
  environment: { backgroundMode: 'sky', environmentMode: 'background' },
};
