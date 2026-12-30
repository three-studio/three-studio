import { createEntity } from '@three-studio/core';
import { environmentLightType, fogType, skyType } from '@three-studio/environment/core';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';
import { skySource } from './scenes';

/** All three on one entity, under the analytic sky, which lights the scene: one of them in the app, where one is drawn. */
export const bench: ModuleBench = {
  unit: (index) =>
    onGrid(
      createEntity('Environment', [
        { ...skyType.create(), source: skySource('procedural') },
        environmentLightType.create(),
        fogType.create(),
      ]),
      index,
      1,
    ),
  count: { node: 10, app: 1 },
  settleFrames: 1,
  bytesPerFrame: 64,
};
