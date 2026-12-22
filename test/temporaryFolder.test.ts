import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import temporaryFolder, { TEMPORARY_FOLDER_VARIABLES } from './temporaryFolder';

describe('the temporary folder of a run', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is where every test makes its own', () => {
    expect(basename(tmpdir())).toMatch(/^studio-tests-/);
  });

  it('goes when the run ends, with what the tests left in it', () => {
    // Stubbed to be put back: the setup writes them, and this run has its own.
    for (const name of TEMPORARY_FOLDER_VARIABLES) vi.stubEnv(name, tmpdir());
    const end = temporaryFolder();
    const folder = tmpdir();
    writeFileSync(join(mkdtempSync(join(folder, 'studio-project-')), 'project.json'), '{}');
    end();
    expect(basename(folder)).toMatch(/^studio-tests-/);
    expect(existsSync(folder)).toBe(false);
  });
});
