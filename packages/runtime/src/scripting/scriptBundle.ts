import { isAssetId, isRecord, type AssetId } from '@three-studio/core';
import { Behaviour, type ScriptProperties } from './ScriptApi';

/** Constructor shape a script must default-export. */
export interface ScriptClass {
  new (): Behaviour;
  properties?: ScriptProperties;
}

/**
 * The classes of one compiled script bundle, by the asset id of each script.
 *
 * A bundle's own, handed to the world that runs it: two worlds given two
 * bundles each run their own, where a table of the page's, filled by whichever
 * bundle was loaded last, was every world's at once.
 */
export type ScriptClasses = ReadonlyMap<AssetId, ScriptClass>;

/** What a compiled script bundle gives a game, and how the game's behaviours tell it from what other kinds give. */
export class ScriptBundle {
  constructor(readonly classes: ScriptClasses) {}
}

/**
 * Whether a value is a script's class: a function whose instances are
 * `Behaviour`s.
 *
 * A default export that is a function and nothing more — a helper's
 * `export default function lerp` — is not one. Taken for one, it failed at its
 * first hook.
 */
function isScriptClass(value: unknown): value is ScriptClass {
  return typeof value === 'function' && value.prototype instanceof Behaviour;
}

/**
 * What a compiled bundle left: each pair of `scripts` whose id is an asset id
 * and whose class extends `Behaviour`.
 *
 * A bundle is a build of the author's code, and what it leaves is whatever that
 * holds, so it is decoded here rather than trusted. Anything else is dropped,
 * as a helper's export always was.
 */
export function scriptClassesOf(bundle: unknown): ScriptClasses {
  const scripts = isRecord(bundle) ? bundle['scripts'] : undefined;
  const classes = new Map<AssetId, ScriptClass>();
  if (!Array.isArray(scripts)) return classes;
  for (const pair of scripts) {
    if (!Array.isArray(pair)) continue;
    const [assetId, scriptClass]: unknown[] = pair;
    if (isAssetId(assetId) && isScriptClass(scriptClass)) classes.set(assetId, scriptClass);
  }
  return classes;
}
