/*
 * What the player says of its modules, for whoever builds a game to choose from.
 *
 * Written as the player is built (`tools/player`), by activating each module
 * and reading the bundler's own graph: a list kept by hand would leave a type
 * out of a game the day somebody forgot it. It is for a build alone, and no
 * game carries it.
 */

/** Its file, beside the player's page. */
export const PLAYER_MODULES = 'modules.json';

/** A module of the player: what it brings a game, and which of the player's files it is. */
export interface PlayerModule {
  readonly id: string;
  /** The modules it runs on. */
  readonly needs: readonly string[];
  /** What loads with it, by path beside the page. The kernel's files, which every game has, are in no module's. */
  readonly files: readonly string[];
  /** What it loads the first time it needs it. */
  readonly later: readonly string[];
  /** Its component types. */
  readonly types: readonly string[];
  /** Its asset kinds. */
  readonly kinds: readonly string[];
  /** What it gives scripts on `this`. */
  readonly members: readonly string[];
}
