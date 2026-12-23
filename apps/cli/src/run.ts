import { parseArgs } from 'node:util';
import { ENGINE_VERSION } from '@three-studio/core';
import { build } from './build';
import { told, type Terminal } from './terminal';

const USAGE = `Usage: three-studio-cli <command>

  build <project> --out <folder> [--profile <id>]
      Builds a project for the web as the editor does: its active build
      profile, or the one of that id.

  --help, --version

Leaves with 0; with 1 when the project or the build is refused; with 2 when the
command is badly written.`;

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
  let command: () => Promise<void>;
  try {
    command = commandOf(args, terminal);
  } catch (cause) {
    terminal.say(`${told('Error', messageOf(cause))}\n\n${USAGE}`);
    return 2;
  }
  try {
    await command();
    return 0;
  } catch (cause) {
    terminal.say(told('Error', messageOf(cause)));
    return 1;
  }
}

/** What the words ask for, ready to run. Throws, with what is wrong, for words that ask for nothing. */
function commandOf(args: readonly string[], terminal: Terminal): () => Promise<void> {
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
  if (values.help === true) return async () => terminal.print(USAGE);
  if (values.version === true) return async () => terminal.print(ENGINE_VERSION);

  const [name, target, extra] = positionals;
  if (name === undefined) throw new Error('No command given.');
  if (extra !== undefined) throw new Error(`"${extra}" is one word too many.`);
  switch (name) {
    case 'build': {
      // An empty word is what a script's variable leaves when nobody set it, and
      // as a path it is the folder the command is run in.
      if (!target) throw new Error('build takes the folder of a project.');
      const { out, profile = null } = values;
      if (!out) throw new Error('build takes --out, the folder to write the build into.');
      return () => build(terminal, target, out, profile);
    }
    default:
      throw new Error(`"${name}" is not a command.`);
  }
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
