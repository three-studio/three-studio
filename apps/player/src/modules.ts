import type { RuntimeRegistries } from '@three-studio/runtime/registries';

/** What a part of a module registers. */
type Activate = (registries: RuntimeRegistries) => unknown;

/** A module a game can load, each of its parts a chunk of its own. */
export interface GameModule {
  readonly id: string;
  readonly core: () => Promise<Activate>;
  readonly runtime: () => Promise<Activate>;
}

/**
 * Every module a game can load, in the order every root activates them: those a
 * module needs, then it, and by id.
 *
 * `activate` is taken as the part lands, and never the part whole: the bundler
 * then sees that nothing reads its other exports, and leaves out of the chunk
 * what only they are for — the scripts' typings, which an editor asks for.
 */
export const MODULES: readonly GameModule[] = [
  {
    id: 'audio',
    core: () => import('@three-studio/audio/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/audio/runtime').then(({ activate }) => activate),
  },
  {
    id: 'particles',
    core: () => import('@three-studio/particles/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/particles/runtime').then(({ activate }) => activate),
  },
  {
    id: 'render3d',
    core: () => import('@three-studio/render3d/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/render3d/runtime').then(({ activate }) => activate),
  },
  {
    id: 'environment',
    core: () => import('@three-studio/environment/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/environment/runtime').then(({ activate }) => activate),
  },
  {
    id: 'physics',
    core: () => import('@three-studio/physics/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/physics/runtime').then(({ activate }) => activate),
  },
  {
    id: 'player-controller',
    core: () => import('@three-studio/player-controller/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/player-controller/runtime').then(({ activate }) => activate),
  },
  {
    id: 'scripting',
    core: () => import('@three-studio/scripting/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/scripting/runtime').then(({ activate }) => activate),
  },
  {
    id: 'water',
    core: () => import('@three-studio/water/core').then(({ activate }) => activate),
    runtime: () => import('@three-studio/water/runtime').then(({ activate }) => activate),
  },
];

/**
 * What the modules `named` register, by part, their files loaded all at once: of
 * every module of the table where that is `null`. In the table's order, which
 * is the one to activate them in.
 *
 * One the player lacks, or whose file does not load, stops the game and is
 * named: what it draws, moves or plays would be missing with nothing said.
 */
export async function loadModules(
  table: readonly GameModule[],
  named: readonly string[] | null,
): Promise<readonly { readonly core: Activate; readonly runtime: Activate }[]> {
  const missing = named?.filter((id) => !table.some((module) => module.id === id)) ?? [];
  if (missing.length > 0) {
    throw new Error(`This game runs on ${missing.join(', ')}, which its player does not have: export it again.`);
  }
  const load = async ({ id, core, runtime }: GameModule) => {
    try {
      const [coreOf, runtimeOf] = await Promise.all([core(), runtime()]);
      return { core: coreOf, runtime: runtimeOf };
    } catch (cause) {
      throw new Error(`The game's ${id} module did not load: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
  };
  return Promise.all(table.filter(({ id }) => named?.includes(id) ?? true).map(load));
}
