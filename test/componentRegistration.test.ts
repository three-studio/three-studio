import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activateCore } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { MODULES } from '../workspace-aliases';
import { everythingMeasured } from './bench/measured';

/*
 * A component type is defined in its owner's core part, and what draws,
 * simulates or runs it in the runtime part: each a line in an `activate`,
 * written by hand. Nothing registers by being imported, so nothing throws for a
 * definition no line lists: the type is absent from the menus, or its entity
 * shows nothing, which reads as a broken asset. And a type that says a game does
 * something with it, when nothing there mounts it, is one an author adds, sets
 * and saves for nothing — two of audio's spent months so.
 *
 * So this starts from the files on disk, the kernel's and each module's, and
 * holds the registries to them.
 */

const root = fileURLToPath(new URL('..', import.meta.url));

const registries = createRuntimeRegistries();
const measured = await everythingMeasured();
activateCore(registries);
for (const { parts } of measured) parts?.get('core')?.(registries);
activateRuntime(registries);
for (const { parts } of measured) parts?.get('runtime')?.(registries);

/** The ids that `definition` finds in the kernel's sources of this layer and in each module's. */
function definedIn(layer: 'core' | 'runtime', definition: RegExp): string[] {
  const folders = [`packages/${layer}/src`, ...MODULES.filter(({ parts }) => parts.includes(layer)).map(({ id }) => `modules/${id}/src/${layer}`)];
  const files = folders.flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => join(root, folder, file)),
  );
  return files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(definition)].flatMap(([, id]) => id ?? [])).sort();
}

const idsOf = (definitions: readonly { readonly id: string }[]): string[] => definitions.map(({ id }) => id).sort();

describe('the component types on disk', () => {
  it('are each registered by the core part that defines them', () => {
    expect(idsOf(registries.components.values())).toEqual(definedIn('core', /defineComponent\(\{\s*id: '([^']+)'/g));
  });

  it('are each drawn by the system a runtime part defines for them', () => {
    expect(idsOf(registries.systems.values())).toEqual(definedIn('runtime', /defineSystem\('([^']+)'/g));
  });

  it('have a system, a subsystem or a behaviour when they say a game does something with them, and none otherwise', () => {
    // An instance is expanded into real entities before a world reads the scene.
    const claimed = registries.components.values().filter(({ id, runtime }) => runtime && id !== 'prefabInstance');
    const answered = new Set<string>([
      ...idsOf(registries.systems.values()),
      ...idsOf(registries.behaviours.values()),
      ...registries.subsystems.values().flatMap(({ mounts }) => mounts ?? []),
    ]);
    expect([...answered].sort()).toEqual(idsOf(claimed));
  });
});
