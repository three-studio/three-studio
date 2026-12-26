import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { combineDisposables, type Disposable } from '@three-studio/core';
import { BundleRefused, type BackendRegistries } from '@three-studio/project';
import { programKind, signalKind } from './core';

/**
 * The samples where a project is open: what only a signal's file says, asked as
 * it is found and each time it changes, and the one file the programs ship as.
 */
export function activate(registries: BackendRegistries): Disposable {
  return combineDisposables([
    registries.assetKindBackends.register({
      id: signalKind.id,
      async settle(file, settings) {
        if (settings.kind !== signalKind.id) return settings;
        return { ...settings, lines: (await readFile(file, 'utf8')).split('\n').length };
      },
    }),
    registries.assetKindBackends.register({
      id: programKind.id,
      /** Each program's text by its id. A line that starts by `wrong` is a fault, by `odd` a warning. */
      async bundle(projectPath, assets) {
        if (assets.length === 0) return null;
        const programs = await Promise.all(
          assets.map(async ({ id, path }) => ({ id, path, text: await readFile(join(projectPath, path), 'utf8') })),
        );
        const saying = (word: string): string[] =>
          programs.flatMap(({ path, text }) =>
            text.split('\n').flatMap((line, at) => (line.startsWith(word) ? [`${path}:${at + 1} — ${line}`] : [])),
          );
        const faults = saying('wrong');
        if (faults.length > 0) throw new BundleRefused('Programs did not compile', faults);
        const text = JSON.stringify(Object.fromEntries(programs.map((program) => [program.id, program.text])));
        return { fileName: 'programs.json', text, warnings: saying('odd') };
      },
    }),
  ]);
}
