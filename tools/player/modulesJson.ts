import { fileURLToPath } from 'node:url';
import { activateCore, assertDefined } from '@three-studio/core';
import type { PlayerModule } from '@three-studio/project/build/playerModules';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import type { Rollup } from 'vite';
import { MODULES, type GameModule } from '../../apps/player/src/modules';
import { manifestsIn, type Manifest } from '../packages/manifests.ts';

/*
 * What the player says of its modules, for an export to choose from
 * (`PlayerModule`). None of it is listed by hand: what a module brings is what
 * activating it registers, and which files it is, what the bundler cut.
 */

/** What is read of a chunk. */
type Chunk = Pick<Rollup.OutputChunk, 'fileName' | 'facadeModuleId' | 'isEntry' | 'imports' | 'dynamicImports'>;

/** What a module is, but for its files, which are a build's. */
type Brought = Omit<PlayerModule, 'files' | 'later'>;

/** What each module of a table brings, learned by activating it, once, after the kernel and those before it. */
export async function whatEachBrings(modules: readonly GameModule[], manifests: readonly Manifest[]): Promise<Brought[]> {
  const registries = createRuntimeRegistries();
  const registered = () => ({
    types: registries.components.values().map(({ id }) => id),
    kinds: registries.assetKinds.values().map(({ id }) => id),
    members: registries.scriptMembers.values().flatMap(({ members }) => Object.keys(members)),
  });
  const brought: Brought[] = [];
  activateCore(registries);
  activateRuntime(registries);
  for (const { id, core, runtime } of modules) {
    const before = registered();
    (await core())(registries);
    (await runtime())(registries);
    const now = registered();
    const { needs } = assertDefined(manifests.find(({ folder }) => folder === `modules/${id}`), `the package.json of ${id}`);
    brought.push({
      id,
      needs: modules.map((other) => other.id).filter((other) => needs.has(`@three-studio/${other}`)),
      types: now.types.filter((type) => !before.types.includes(type)),
      kinds: now.kinds.filter((kind) => !before.kinds.includes(kind)),
      members: now.members.filter((member) => !before.members.includes(member)),
    });
  }
  return brought;
}

/** Each module with its files, off the chunks a build of the player made. */
export function playerModulesOf(modules: readonly Brought[], chunks: readonly Chunk[]): PlayerModule[] {
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  /** The files these lead to, by what `next` says of each, `without` those. */
  const reached = (from: readonly string[], next: (chunk: Chunk) => readonly string[], without: ReadonlySet<string>): Set<string> => {
    const files = new Set(from);
    // A set goes on through what is added to it on the way.
    for (const file of files) {
      const chunk = byFile.get(file);
      for (const other of chunk === undefined ? [] : next(chunk)) if (!without.has(other)) files.add(other);
    }
    return files;
  };
  const atOnce = ({ imports }: Chunk): readonly string[] => imports;
  const ever = ({ imports, dynamicImports }: Chunk): readonly string[] => [...imports, ...dynamicImports];
  const partsOf = (owned: RegExp): string[] => chunks.filter((chunk) => owned.test(chunk.facadeModuleId ?? '')).map(({ fileName }) => fileName);

  // The kernel's are what a game with no module can come to load: a file one of
  // its first uses shares with a module ships all the same without the module.
  const entries = chunks.filter(({ isEntry }) => isEntry).map(({ fileName }) => fileName);
  const kernel = reached(entries, ever, new Set(partsOf(/\/modules\/[^/]+\/src\/[^/]+\/index\.ts$/)));
  return modules.map((module) => {
    const parts = partsOf(new RegExp(`/modules/${module.id}/src/[^/]+/index\\.ts$`));
    const files = reached(parts, atOnce, kernel);
    const later = [...reached(parts, ever, kernel)].filter((file) => !files.has(file));
    return { ...module, files: [...files].sort(), later: later.sort() };
  });
}

/*
 * Asked as this file is run and not in the function below: the plugin runs it
 * by Vite's runner, which is closed by the time it answers, and a part is
 * imported when it is asked for.
 */
const BROUGHT = await whatEachBrings(MODULES, manifestsIn(fileURLToPath(new URL('../..', import.meta.url)), 'modules'));

/** `modules.json`, for the chunks a build of the player made. */
export function modulesJson(chunks: readonly Chunk[]): string {
  return JSON.stringify(playerModulesOf(BROUGHT, chunks), null, 2);
}
