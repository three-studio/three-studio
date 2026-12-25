import { colliderType, createColliderShape, createEntity, rigidbodyType } from '@three-studio/core';
import { playerControllerType } from '@three-studio/player-controller/core';
import { floor, physics, rapierHolds } from '../../../test/bench/features/physics';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';

/** One player standing on a floor: a game has one. */
export const bench: ModuleBench = {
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
  needs: [physics.id],
  faults: {
    atRest: 'Physics’ own: F38.',
    givenBack: 'A destroyed player leaves its character controller in Rapier: F38.',
    removal: 'Physics’ own, of its body: F38.',
  },
};
