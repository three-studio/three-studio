import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RecordReader, checks, decodeJson, listDecoder, listOf, unwrap, type Decoder } from '@three-studio/core';
import { AssetError } from '../assets/assetFiles';

/*
 * What the player says of its modules, for an export to choose from.
 *
 * Written as the player is built (`tools/player`), by activating each module
 * and reading the bundler's own graph: a list kept by hand would leave a type
 * out of a game the day somebody forgot it. It is for the export alone, and no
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

const strings = listOf(checks.string);

const decodeModules: Decoder<PlayerModule[]> = listDecoder((value, path) => {
  const module = new RecordReader(value, path);
  return module.done({
    id: module.read('id', checks.string),
    needs: module.read('needs', strings),
    files: module.read('files', strings),
    later: module.read('later', strings),
    types: module.read('types', strings),
    kinds: module.read('kinds', strings),
    members: module.read('members', strings),
  });
});

/** The modules of a built player, in the order a game activates them. */
export async function readPlayerModules(player: string): Promise<readonly PlayerModule[]> {
  try {
    const text = await readFile(join(player, PLAYER_MODULES), 'utf8');
    return unwrap(decodeModules(unwrap(decodeJson(text), PLAYER_MODULES), []), PLAYER_MODULES);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new AssetError(`The web player does not say what its modules are: ${reason}\nRebuild it: \`npm run build:web\`.`);
  }
}
