import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR } from '@three-studio/core';

/**
 * What the editor guarantees, written to `.studio/` on every open so it tracks
 * the editor rather than whatever shipped when the project was created.
 */
const STUDIO_TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'bundler',
    lib: ['ES2023', 'DOM'],
    strict: true,
    noEmit: true,
    allowJs: true,
    skipLibCheck: true,
  },
  include: ['assets/**/*.ts', 'assets/**/*.js', '.studio/studio-runtime.d.ts'],
};

/**
 * What the project gets, once.
 *
 * It only extends ours, so an author can add paths, turn a rule off, or point
 * an editor plugin at it, and the next open will not undo that. The previous
 * version rewrote the whole file every time a project was opened — a
 * customisation survived until the next launch, which is the kind of loss
 * nobody connects to its cause.
 */
const PROJECT_TSCONFIG = { extends: './.studio/tsconfig.json' };

/**
 * The project's TypeScript config, written on open so scripts are typed in
 * whatever editor is used: ours under `.studio/`, and the project's own once.
 */
export async function writeScriptTsconfig(projectPath: string): Promise<void> {
  const cacheDir = join(projectPath, CACHE_DIR);
  await mkdir(cacheDir, { recursive: true });
  // Paths are relative to the file that declares them, so what sits one level
  // down has to reach back up for the sources.
  await writeFile(
    join(cacheDir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        ...STUDIO_TSCONFIG,
        include: STUDIO_TSCONFIG.include.map((pattern) => `../${pattern}`),
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  const projectFile = join(projectPath, 'tsconfig.json');
  try {
    await stat(projectFile);
    return; // Already there, and possibly edited. Leave it alone.
  } catch {
    // Absent: write the one-line file that points at ours.
  }
  await writeFile(projectFile, `${JSON.stringify(PROJECT_TSCONFIG, null, 2)}\n`, 'utf8');
}
