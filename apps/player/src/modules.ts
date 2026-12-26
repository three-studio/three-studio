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
];
