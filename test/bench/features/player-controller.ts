import {
  colliderType,
  createColliderShape,
  createEntity,
  playerControllerType,
  rigidbodyType,
} from '@three-studio/core';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';
import { floor, physics, rapierHolds } from './physics';

/** One player standing on a floor: a game has one. */
export const playerController: Feature = {
  id: 'player-controller',
  registers: ['playerController', 'player-controller'],
  sources: [
    'node_modules/nipplejs',
    'packages/core/src/components/playerController',
    'packages/editor/src/components/playerController',
    'packages/runtime/src/controllers',
  ],
  needs: [physics.id],
  bench: {
    unit: (index) =>
      onGrid(
        createEntity('Player', [
          playerControllerType.create(),
          { ...colliderType.create(), shape: { ...createColliderShape('capsule'), radius: 0.3, height: 1.7 } },
          { ...rigidbodyType.create(), bodyType: 'kinematicPosition' },
        ]),
        index,
        3,
        1,
      ),
    count: { node: 1, app: 1 },
    settleFrames: 60,
    bytesPerFrame: 3584,
    around: () => [floor()],
    held: rapierHolds,
  },
  faults: {
    atRest: 'Physics’ own: F38.',
    givenBack: 'A destroyed player leaves its character controller in Rapier: F38.',
    removal: 'Physics’ own, of its body: F38.',
  },
};
