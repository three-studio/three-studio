import { resolve } from 'node:path';
import type { GameBuilder, Terminal } from './terminal';

/**
 * Compares a build with the list of files it was written with.
 *
 * A folder with no list is refused rather than found different: it cannot be
 * compared, and may be no build at all.
 *
 * @returns Whether every file is as it was written. Each that is not is printed.
 */
export async function verify({ print }: Terminal, builder: GameBuilder, folder: string): Promise<boolean> {
  const { ok, missing, changed, unexpected } = await builder.verify(resolve(folder));
  const differences = [
    ...missing.map((path) => `Missing: ${path}`),
    ...changed.map((path) => `Changed: ${path}`),
    ...unexpected.map((path) => `Not in the build: ${path}`),
  ];
  print(ok ? 'Every file is as it was written.' : differences.join('\n'));
  return ok;
}
