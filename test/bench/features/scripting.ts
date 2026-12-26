import { createEntity, fixedId, scriptKind, scriptType } from '@three-studio/core';
import { Behaviour, ScriptBundle } from '@three-studio/runtime';
import type { Feature } from '../feature';
import { onGrid } from '../moduleBench';

const TURNING = fixedId('asset', 'turning');

/** What the app compiles from `SOURCE`. */
class Turning extends Behaviour {
  override onUpdate(delta: number): void {
    this.transform.rotation.y += delta;
  }
}

/* Lines joined: one opening with `import` would read as this file's own import to the architecture test. */
const SOURCE = [
  `import { Behaviour } from '@three-studio/runtime';`,
  ``,
  `export default class Turning extends Behaviour {`,
  `  onUpdate(delta: number): void {`,
  `    this.transform.rotation.y += delta;`,
  `  }`,
  `}`,
  ``,
].join('\n');

/** Entities each turned by a script of its own. */
export const scripting: Feature = {
  id: 'scripting',
  registers: ['script', 'scripts'],
  sources: [
    'packages/core/src/components/script',
    'packages/editor/src/components/script',
    'packages/editor/src/services/scripts.ts',
    'packages/host-api/src/scripts.ts',
    'packages/runtime/src/scripting',
  ],
  needs: [],
  bench: {
    unit: (index) => onGrid(createEntity('Turning', [{ ...scriptType.create(), assetId: TURNING }]), index, 1.5),
    count: { node: 1000, app: 1000 },
    settleFrames: 1,
    bytesPerFrame: 64,
    files: () => [{ assetId: TURNING, path: 'scripts/Turning.ts', contents: SOURCE }],
    inNode: () => ({ options: { bundles: new Map([[scriptKind.id, new ScriptBundle(new Map([[TURNING, Turning]]))]]) } }),
  },
};
