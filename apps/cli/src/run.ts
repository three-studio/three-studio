import { parseArgs } from 'node:util';
import { ENGINE_VERSION } from '@three-studio/core';
import { build } from './build';
import { check } from './check';
import { messageOf, told, type GameBuilder, type Terminal } from './terminal';
import { verify } from './verify';

const USAGE = `Usage: three-studio-cli <command>

  build <project> --out <folder> [--profile <id>]
      Builds a project for the web as the editor does: its active build
      profile, or the one of that id.
  check <project>
      Reads all of a project and compiles its scripts, and builds nothing.
  verify <folder>
      Compares a build with the list of files it was written with.

  --help, --version

Leaves with 0; with 1 when the answer is no: a project or a build refused, an
error found, a file that differs; with 2 when the command is badly written.`;

/**
 * Runs one command line.
 *
 * Given all it touches, so that its tests run it in Node with a player of their
 * own, and read what it printed apart from what it said.
 *
 * @returns The status to leave with: 0; 1 when the answer is no; 2 when the
 *   command is badly written, which is said with how to write it.
 */
export async function run(args: readonly string[], terminal: Terminal): Promise<0 | 1 | 2> {
  let command: () => Promise<boolean>;
  try {
    command = commandOf(args, terminal);
  } catch (cause) {
    terminal.say(`${told('Error', messageOf(cause))}\n\n${USAGE}`);
    return 2;
  }
  try {
    return (await command()) ? 0 : 1;
  } catch (cause) {
    terminal.say(told('Error', messageOf(cause)));
    return 1;
  }
}

/** What the words ask for, ready to answer yes or no. Throws, with what is wrong, for words that ask for nothing. */
function commandOf(args: readonly string[], terminal: Terminal): () => Promise<boolean> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      profile: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean' },
    },
  });
  const asked = values.help === true ? USAGE : values.version === true ? ENGINE_VERSION : null;
  if (asked !== null) {
    return async () => {
      terminal.print(asked);
      return true;
    };
  }

  const [name, target, extra] = positionals;
  if (extra !== undefined) throw new Error(`"${extra}" is one word too many.`);
  const { out, profile } = values;
  const alone = (missing: string): string => {
    if (out !== undefined || profile !== undefined) throw new Error('--out and --profile are for build.');
    return given(target, missing);
  };
  switch (name) {
    case undefined:
      throw new Error('No command given.');
    case 'build': {
      const project = given(target, 'build takes the folder of a project.');
      const folder = given(out, 'build takes --out, the folder to write the build into.');
      return async () => build(terminal, builderOf(terminal), project, folder, profile ?? null);
    }
    case 'check': {
      const project = alone('check takes the folder of a project.');
      return () => check(terminal, project);
    }
    case 'verify': {
      const folder = alone('verify takes the folder of a build.');
      return async () => verify(terminal, builderOf(terminal), folder);
    }
    default:
      throw new Error(`"${name}" is not a command.`);
  }
}

function builderOf({ builder }: Terminal): GameBuilder {
  if (builder === null) throw new Error('This command line builds no game: the module that does is not in it.');
  return builder;
}

/**
 * A word a command cannot do without. An empty one is none: it is what a
 * script's variable leaves when nobody set it, and as a path it is the folder
 * the command is run in.
 */
function given(word: string | undefined, missing: string): string {
  if (word === undefined || word === '') throw new Error(missing);
  return word;
}
