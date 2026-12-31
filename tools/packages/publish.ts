import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { packagesInOrder, type Manifest } from './manifests.ts';
import { run } from './outside.ts';

/*
 * `npm run publish:packages`, once the check from outside has built the
 * packages and passed them: says what it would send to npm, and with
 * `-- --yes` sends it.
 *
 * Each package after what it needs, so that nobody can install one before what
 * it takes is there; and none the registry holds already, so that a
 * publication cut short — a second factor let go by, a network that drops —
 * goes on from where it stopped. npm's own `--workspaces` goes by folder, and
 * stops at the first one it sent before.
 */
export async function publish(repo: string, yes: boolean): Promise<void> {
  const packages = packagesInOrder(repo);
  const there = await Promise.all(packages.map((it) => isThere(it, repo)));

  for (const [index, { folder, name, version }] of packages.entries()) {
    console.log(`${name}@${version}${there[index] === true ? ' is there already' : ''}`);
    if (!yes || there[index] === true) continue;
    // As the check built it: a package's own script would build them all again. And npm talks to whoever is here, to
    // whom it may ask for a second factor.
    const [code] = await once(spawn('npm', ['publish', `./${folder}`, '--ignore-scripts'], { cwd: repo, stdio: 'inherit' }), 'exit');
    if (code !== 0) throw new Error(`${folder} was not sent, nor what comes after it. The same command goes on from there.`);
  }
  if (!yes) console.log('Nothing was sent: `npm run publish:packages -- --yes` does it.');
}

/** Whether the registry holds a package at its version. npm answers with an E404 for a name it never heard, or a version nobody sent. */
async function isThere({ name, version }: Manifest, repo: string): Promise<boolean> {
  try {
    return (await run('npm', ['view', `${name}@${version}`, 'version', '--loglevel', 'error'], repo)).trim() !== '';
  } catch (cause) {
    if (String(cause).includes('E404')) return false;
    throw cause;
  }
}

if (import.meta.main) await publish(fileURLToPath(new URL('../..', import.meta.url)), process.argv.includes('--yes'));
