import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { extname, join, posix, sep } from 'node:path';
import { safeFileName } from '@three-studio/core';

/*
 * The small things every other asset module needs, and one error type.
 *
 * Split out of `assets.ts`, which was 856 lines and four jobs, all of them
 * taking `projectPath` as a first argument — a namespace over a project rather
 * than a module. These are what the other three share, plus what four modules
 * outside this folder import.
 */

export class AssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssetError';
  }
}

/** What is read and hashed at a time: under a millisecond's work, between which the process answers. */
const HASHED_AT_ONCE = 1024 * 1024;

/**
 * A file's SHA-256, a piece at a time: a model of 200 MB hashed whole held the
 * main process for the tenth of a second it takes, and its bytes in memory.
 *
 * A loop rather than a stream, which costs a small file 0.1 ms more, and a
 * project just copied has thousands to adopt.
 */
export async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  const file = await open(path);
  try {
    let { size: left } = await file.stat();
    const piece = Buffer.allocUnsafe(Math.min(left, HASHED_AT_ONCE));
    while (left > 0) {
      const { bytesRead } = await file.read(piece, 0, piece.length);
      if (bytesRead === 0) break; // Shorter than it was a moment ago.
      hash.update(piece.subarray(0, bytesRead));
      left -= bytesRead;
    }
    return hash.digest('hex');
  } finally {
    await file.close();
  }
}

/** `tree.glb`, then `tree-1.glb`, so an import never silently overwrites. */
/**
 * @param extension Overrides the extension used to build the suffixed variant.
 *   Needed for compound extensions: without it `Brick.material.json` collides
 *   into `Brick.material-1.json`, which no longer reads as a material.
 */
/** `Tree`, then `Tree-1`, so a second import never lands in the first's folder. */
export async function uniqueFolderName(
  projectPath: string,
  directory: string,
  name: string,
): Promise<string> {
  const safe = safeFileName(name) || 'Model';

  for (let index = 0; index < 1000; index++) {
    const candidate = index === 0 ? safe : `${safe}-${index}`;
    try {
      await stat(join(projectPath, directory, candidate));
    } catch {
      return candidate;
    }
  }
  return `${safe}-${Date.now()}`;
}

export async function uniqueFileName(
  projectPath: string,
  directory: string,
  fileName: string,
  extension = extname(fileName),
): Promise<string> {
  const base = fileName.slice(0, fileName.length - extension.length);

  for (let index = 0; index < 1000; index++) {
    const candidate = index === 0 ? fileName : `${base}-${index}${extension}`;
    try {
      await stat(join(projectPath, directory, candidate));
    } catch {
      return candidate;
    }
  }
  return `${base}-${Date.now()}${extension}`;
}

/**
 * A folder under `assets/` and each one it is in, the shallowest first: what
 * `mkdir -p` may have made. The ones the manifest already holds are dropped
 * where the change is applied.
 */
export function foldersTo(folder: string): string[] {
  const segments = folder === '' ? [] : folder.split('/');
  return segments.map((_, index) => segments.slice(0, index + 1).join('/'));
}

/** Manifest paths are always posix so they read the same on every platform. */
export function toPosix(path: string): string {
  return path.split(sep).join(posix.sep);
}
