import { combineDisposables, type Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { scriptChannels } from './channels';
import { scriptBackend } from './kind';

/* Scripting, the backend part: a project's scripts compiled, made from a template and typed, where the project is open. */

/** Registers what the windows ask of the scripts, and the one file they ship as. Disposing takes them out again. */
export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables([
    registries.assetKindBackends.register(scriptBackend),
    ...scriptChannels.map((channel) => registries.channels.register(channel)),
  ]);
}
