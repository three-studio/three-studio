import { combineDisposables, type CoreRegistries, type Disposable } from '@three-studio/core';
import { ScriptImporter } from './importer';
import { scriptKind } from './kind';
import type { ScriptComponent } from './schema';
import { scriptType } from './type';

/* Scripting, the core part: a script on an entity, and the files of a project that are one. */

declare module '@three-studio/core' {
  interface ComponentTypes {
    script: ScriptComponent;
  }
}

/** Registers the script's component type, its asset kind and its importer. Disposing takes them out again. */
export function activate(registries: CoreRegistries): Disposable {
  return combineDisposables([
    registries.components.register(scriptType),
    registries.assetKinds.register(scriptKind),
    registries.importers.register(new ScriptImporter()),
  ]);
}

export { scriptKind, scriptType };
export type { ScriptSettings } from './kind';
export type { ScriptComponent, ScriptPropValue } from './schema';
