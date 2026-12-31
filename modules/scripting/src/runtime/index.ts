import { combineDisposables, type Disposable } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { scriptBehaviour } from './behaviour';
import { scriptBundleLoader } from './loader';

/*
 * Scripting, the runtime part: a project's compiled scripts loaded into a page,
 * and each run on its entity. What a script acts through is the kernel's, for a
 * module to run classes of its own on as this one does.
 */

/** Registers what loads the scripts' one file, and what runs a script on an entity. Disposing takes them out again. */
export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.bundleLoaders.register(scriptBundleLoader),
    registries.behaviours.register(scriptBehaviour),
  ]);
}

export { ScriptBundle, type ScriptClasses } from './bundle';
export { loadScriptBundle } from './loader';
export { reservedScriptNames, scriptTypings } from './typings';
