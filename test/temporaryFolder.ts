import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What `tmpdir()` reads: the first on macOS and Linux, the others on Windows. */
export const TEMPORARY_FOLDER_VARIABLES: readonly string[] = ['TMPDIR', 'TEMP', 'TMP'];

/**
 * One temporary folder for a whole run of the tests, deleted when it ends.
 *
 * A test that needs a project on disk makes a folder with `mkdtemp`, and most
 * never deleted it: 602 of them stayed after each run, 65,851 after a month, in
 * a folder macOS had not emptied since its last restart. Cleaning up in every
 * test is a rule the next one forgets. Vitest runs this before it starts a
 * worker, which inherits these variables: whatever a test makes under `tmpdir()`
 * lands in here, and goes with it.
 */
export default function temporaryFolder(): () => void {
  const folder = mkdtempSync(join(tmpdir(), 'studio-tests-'));
  for (const name of TEMPORARY_FOLDER_VARIABLES) process.env[name] = folder;
  return () => rmSync(folder, { recursive: true, force: true });
}
