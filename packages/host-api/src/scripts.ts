import { RecordReader, checks, fixedId, listOf, type DecodePath, type Decoded } from '@three-studio/core';
import { noArguments, nothing, oneArgument, text, twoArguments } from './channels';
import type { ContributedChannel } from './contributed';

export interface ScriptBuildResult {
  /** One classic script, which the window loads from a blob and which leaves its classes there. */
  code: string;
  errors: string[];
  warnings: string[];
  scriptCount: number;
}

/** The scripts compiled into one file, with what the compiler said. */
export function decodeScriptBuildResult(value: unknown, path: DecodePath = []): Decoded<ScriptBuildResult> {
  const result = new RecordReader(value, path);
  return result.done({
    code: result.read('code', checks.string),
    errors: result.read('errors', listOf(checks.string)),
    warnings: result.read('warnings', listOf(checks.string)),
    scriptCount: result.read('scriptCount', checks.number),
  });
}

/** What a window asks of the open project's scripts. */
export const SCRIPT_CHANNELS = {
  /** Compiles every script in the project into one file. */
  build: { name: fixedId('channel', 'scripts.build'), args: noArguments(), reply: decodeScriptBuildResult },
  /**
   * Creates a script file from a template, of that class name, in that folder —
   * `''` being Automatic, `scripts/` —, and returns its asset path.
   */
  create: { name: fixedId('channel', 'scripts.create'), args: twoArguments(text, text), reply: text },
  /**
   * Writes the scripts' typings into the open project, as the window generated
   * them: from the registries it runs, which know what each module gives
   * scripts. The main process activates no runtime part, and cannot.
   */
  writeTypings: { name: fixedId('channel', 'scripts.writeTypings'), args: oneArgument(text), reply: nothing },
} as const satisfies Record<string, ContributedChannel<readonly unknown[], unknown>>;
