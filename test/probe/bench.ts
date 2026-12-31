import { createEntity, fixedId } from '@three-studio/core';
import { AssetCache, createRuntimeRegistries } from '@three-studio/runtime';
import { onGrid, type ModuleBench } from '../bench/moduleBench';
import { activate as activateCore, probeSignType, probeTapeKind } from './core';
import { activate as activateRuntime } from './runtime';

const TAPE = fixedId('asset', 'tape');

/** Signs that turn, each holding the one tape: read once, and given back by the last. */
export const bench: ModuleBench = {
  unit: (index) => onGrid(createEntity('Sign', [{ ...probeSignType.create(), tapeId: TAPE }]), index, 1.5),
  count: { node: 1000, app: 100 },
  settleFrames: 1,
  bytesPerFrame: 64,
  held: (world) => world.options.assets.stats.held,
  inNode: () => {
    const registries = createRuntimeRegistries();
    activateCore(registries);
    activateRuntime(registries);
    const resolver = { url: () => 'data:,ready', settings: () => probeTapeKind.create() };
    return { options: { assets: new AssetCache(registries, { resolver, idleBudgetBytes: 0 }) } };
  },
};
