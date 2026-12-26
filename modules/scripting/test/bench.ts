import { createEntity, fixedId } from '@three-studio/core';
import { Behaviour } from '@three-studio/runtime';
import { scriptKind, scriptType } from '@three-studio/scripting/core';
import { ScriptBundle } from '@three-studio/scripting/runtime';
import { onGrid, type ModuleBench } from '../../../test/bench/moduleBench';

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
export const bench: ModuleBench = {
  unit: (index) => onGrid(createEntity('Turning', [{ ...scriptType.create(), assetId: TURNING }]), index, 1.5),
  count: { node: 1000, app: 1000 },
  settleFrames: 1,
  bytesPerFrame: 64,
  files: () => [{ assetId: TURNING, path: 'scripts/Turning.ts', contents: SOURCE }],
  inNode: () => ({ options: { bundles: new Map([[scriptKind.id, new ScriptBundle(new Map([[TURNING, Turning]]))]]) } }),
};
