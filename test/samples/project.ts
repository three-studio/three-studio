import { readFile } from 'node:fs/promises';
import type { Disposable } from '@three-studio/core';
import type { BackendRegistries } from '@three-studio/project';
import { signalKind } from './core';

/** The samples where a project is open: what only a signal's file says, asked as it is found and each time it changes. */
export function activate(registries: BackendRegistries): Disposable {
  return registries.assetKindBackends.register({
    id: signalKind.id,
    async settle(file, settings) {
      if (settings.kind !== signalKind.id) return settings;
      return { ...settings, lines: (await readFile(file, 'utf8')).split('\n').length };
    },
  });
}
