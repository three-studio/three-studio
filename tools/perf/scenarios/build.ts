import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { shellEnvironment } from '../launch/electron';

const exec = promisify(execFile);

/**
 * The project built into `out` by the command line `repo` built, as anybody
 * builds one: its active profile, and the player that command line is packed
 * with. A process of its own, from its launch to its exit.
 */
export async function buildGame(repo: string, project: string, out: string): Promise<void> {
  const args = [join(repo, 'apps/cli/dist/cli.js'), 'build', project, '--out', out];
  await exec(process.execPath, args, { env: shellEnvironment(/^PERF_/) });
}
