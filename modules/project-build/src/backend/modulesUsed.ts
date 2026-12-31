import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RecordReader, checks, decodeJson, listDecoder, listOf, unwrap, type Decoder } from '@three-studio/core';
import type { ShippedModule } from '@three-studio/project-build/host-api';
import { PLAYER_MODULES, type PlayerModule } from '@three-studio/project';

/* The modules of the player a build carries, chosen from what the player says of its own. */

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
    throw new Error(`The web player does not say what its modules are: ${reason}\nRebuild it: \`npm run build:web\`.`);
  }
}

/** What a build ships, for the modules it runs on to be read off. */
interface Shipped {
  /** The type of every component its scenes and its documents hold. */
  readonly types: ReadonlySet<string>;
  /** The kind of every asset in it. */
  readonly kinds: ReadonlySet<string>;
  /** Its kinds' one files: its scripts, compiled. */
  readonly texts: readonly string[];
}

/** A comment that begins a line. One after code is read as code: a game with a module too many still plays. */
const COMMENT = /^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm;

/**
 * The modules a build runs on, each with what asked for it, in the order of
 * `table`: those whose component or asset it holds, those a script asks for, and
 * those these need.
 *
 * A script asks by quoting a type, or by reading on `this` what a module gives
 * scripts: `this.physics` answers in Play with no body in the scene, and would
 * be missing from the build alone. One that puts a type's name together as it
 * runs asks for nothing that can be read here, and is told so by the game.
 */
export function modulesUsed(table: readonly PlayerModule[], { types, kinds, texts }: Shipped): ShippedModule[] {
  // esbuild keeps the comments of a class's body, and code left in one asks for nothing.
  const code = texts.map((text) => text.replace(COMMENT, '')).join('\n');
  const quoted = (type: string): boolean => ['"', "'", '`'].some((quote) => code.includes(`${quote}${type}${quote}`));
  const read = (member: string): boolean =>
    new RegExp(`\\bthis\\??\\.${member}\\b|[{,]\\s*${member}\\b[^{}]*\\}\\s*=\\s*this\\b`).test(code);

  const used: { module: PlayerModule; because: string }[] = [];
  const whatAsksFor = (module: PlayerModule): string | undefined => {
    const held = module.types.find((type) => types.has(type));
    if (held !== undefined) return `a scene or a prefab holds ${withArticle(held)}`;
    const kind = module.kinds.find((id) => kinds.has(id));
    if (kind !== undefined) return `${withArticle(kind)} asset ships`;
    const named = module.types.find(quoted);
    if (named !== undefined) return `a script names "${named}"`;
    const member = module.members.find(read);
    if (member !== undefined) return `a script reads this.${member}`;
    const needing = used.find(({ module: { needs } }) => needs.includes(module.id));
    return needing && `${needing.module.id} needs it`;
  };
  // From the last: a module comes after those it needs.
  for (const module of table.toReversed()) {
    const because = whatAsksFor(module);
    if (because !== undefined) used.unshift({ module, because });
  }
  return used.map(({ module, because }) => ({ id: module.id, because }));
}

const withArticle = (id: string): string => `${/^[aeiou]/i.test(id) ? 'an' : 'a'} ${id}`;
