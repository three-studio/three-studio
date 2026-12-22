import { fixedId } from '@three-studio/core';
import { decodeScriptBuildResult } from './bridge';
import { noArguments } from './channels';
import type { ContributedChannel } from './contributed';

/** What a window asks of the open project's scripts. */
export const SCRIPT_CHANNELS = {
  /** Compiles every script in the project into one module. */
  build: { name: fixedId('channel', 'scripts.build'), args: noArguments(), reply: decodeScriptBuildResult },
} as const satisfies Record<string, ContributedChannel<readonly unknown[], unknown>>;
