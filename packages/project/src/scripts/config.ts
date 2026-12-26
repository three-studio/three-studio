import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE_DIR } from '@three-studio/core';
import { atomicWrite } from '../atomicWrite';
import { isNotFound } from '../paths';

/**
 * What the editor guarantees, kept in `.studio/` as this version writes it, so
 * it tracks the editor rather than whatever shipped when the project was
 * created.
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
  // Paths are relative to the file that declares them, so what sits one level
  // down has to reach back up for the sources.
  include: ['../assets/**/*.ts', '../assets/**/*.js', '../.studio/studio-runtime.d.ts'],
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

const textOf = (config: object): string => `${JSON.stringify(config, null, 2)}\n`;

/**
 * The project's TypeScript config: what types its scripts in whatever editor is
 * used, and tells the compiler what a class field means. Ours under `.studio/`,
 * and the project's own once.
 *
 * Asked for by every build and as a window opens the project, so it writes only
 * what differs, and whole: a device launch may compile while Play does.
 */
export async function writeScriptTsconfig(projectPath: string): Promise<void> {
  const ours = join(projectPath, CACHE_DIR, 'tsconfig.json');
  if ((await found(ours)) !== textOf(STUDIO_TSCONFIG)) await writeInCache(projectPath, 'tsconfig.json', textOf(STUDIO_TSCONFIG));
  // Already there, and possibly edited: left alone.
  const theirs = join(projectPath, 'tsconfig.json');
  if ((await found(theirs)) === null) await atomicWrite(theirs, textOf(PROJECT_TSCONFIG));
}

/**
 * The declaration of `@three-studio/runtime` its scripts see, which the editor
 * window generates from the registries it runs (`scriptTypings`): what each
 * module gives scripts is known there, and this process activates no runtime part.
 *
 * Whole or not at all, as each window of a project writes it as it opens.
 */
export async function writeScriptTypings(projectPath: string, text: string): Promise<void> {
  await writeInCache(projectPath, 'studio-runtime.d.ts', text);
}

async function writeInCache(projectPath: string, name: string, text: string): Promise<void> {
  await mkdir(join(projectPath, CACHE_DIR), { recursive: true });
  await atomicWrite(join(projectPath, CACHE_DIR, name), text);
}

/** A file's text, or `null` when there is none. */
async function found(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (cause) {
    if (isNotFound(cause)) return null;
    throw cause;
  }
}
