import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  ENGINE_VERSION,
  SCENES_DIR,
  SCENE_FILE_SUFFIX,
  checks,
  decodeJson,
  invalid,
  isRecord,
  isSceneId,
  missing,
  sceneName,
  type Decoded,
  type ProjectContents,
  type RefusedFile,
  type SceneEntry,
  type SceneId,
} from '@three-studio/core';
import { FileIndex, stampOf } from './projectIndex';

/**
 * What the scene index was built by: the app version, and what an id is.
 *
 * The second half is not decoration. A build before scene ids were checked
 * listed a scene file with no id under its **path**, and cached the path as its
 * id. Its index still says the file is unchanged, and it is: what changed is
 * that a path is not an id. So that index is read again, and not reused.
 */
const SCENE_INDEX_BUILT_BY = `${ENGINE_VERSION}:ids-are-checked`;

/**
 * Every scene in the project, read off the disk.
 *
 * `scenes/` is walked rather than a list being consulted, because a list is a
 * cache of exactly this walk and could go stale: a scene copied in the Finder
 * was invisible, and one deleted there stopped the project from opening.
 *
 * The id lives inside each document, which made this read every scene whole to
 * get twelve characters out of the front of it — twenty scenes of three
 * thousand entities is 24 MB read for 20 ids, and it took 75 ms every time a
 * project opened or a scene was created. The index turns that into a `stat`
 * each; it is keyed on mtime and size, so a scene edited anywhere is read
 * again, and a missing or stale index costs one slow walk.
 *
 * A file that cannot be parsed is not listed rather than thrown on: one broken
 * scene must not be a project that will not open. Nor is one that has no id of
 * its own (`readSceneId`). Each is carried beside the list, with why, for the
 * editor to name when the project opens.
 */
export async function discoverScenes(projectPath: string): Promise<Pick<ProjectContents, 'scenes' | 'refusedScenes'>> {
  const found: SceneEntry[] = [];
  const refused: RefusedFile[] = [];
  // Nothing here is repaired or filled in on read, so the id in the file is the
  // whole of what is cached — and it is checked when it is reused, since an
  // index is a file somebody may have edited.
  const index = await FileIndex.open(projectPath, 'scenes.index.json', SCENE_INDEX_BUILT_BY);

  const walk = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      // No `scenes/` at all, or one that cannot be read. A project with no
      // scenes is a thing `Project.load` reports; it is not a thing to throw
      // about from here.
      return;
    }
    for (const entry of entries) {
      const child = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(child);
      } else if (entry.name.endsWith(SCENE_FILE_SUFFIX)) {
        const path = toPosix(relative(projectPath, child));
        const stamp = await stampOf(child);
        if (stamp === null) continue;

        const cached = index.reuse(path, stamp);
        const read: Decoded<SceneId> = isSceneId(cached) ? { ok: true, value: cached } : await readSceneId(child);
        if (!read.ok) {
          refused.push({ path, diagnostics: read.diagnostics });
          continue;
        }
        const id = read.value;
        if (id !== cached) index.put(path, stamp, id);
        found.push({ id, name: sceneName(path), path, shadowedBy: null });
      }
    }
  };
  await walk(join(projectPath, SCENES_DIR));

  // Sorted before the ids are resolved, and by code unit rather than by locale,
  // so "the first one" is a property of the project rather than of the order
  // this file system happened to hand the entries back in — or of the machine
  // reading it.
  const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  found.sort(byPath);
  refused.sort(byPath);

  const claimed = new Map<string, string>();
  for (const entry of found) {
    const winner = claimed.get(entry.id);
    if (winner === undefined) claimed.set(entry.id, entry.path);
    else entry.shadowedBy = winner;
  }
  await index.save();
  return { scenes: found, refusedScenes: refused };
}

/**
 * The `SceneDoc.id` in a scene file, or why the scene cannot be listed.
 *
 * Parsed rather than decoded: `decodeScene` reads the whole of a document, and
 * this runs once per file every time a project opens. What the rest of the
 * file holds is said when the scene is opened.
 *
 * A file with no id is not listed. A hand-written `.scene.json` carries no
 * identity of its own, and addressing it by its path would be a reference that
 * its next move breaks — the start scene, a build profile and a window's URL
 * with it, none of them saying why. A reference is an identifier, never a
 * path, and a file that has none is not one anything can refer to.
 */
async function readSceneId(file: string): Promise<Decoded<SceneId>> {
  const parsed = decodeJson(await readFile(file, 'utf8'));
  if (!parsed.ok) return parsed;
  const scene = parsed.value;
  if (!isRecord(scene)) return { ok: false, diagnostics: [invalid([], 'an object', scene)] };
  const id = scene['id'];
  if (isSceneId(id)) return { ok: true, value: id };
  return { ok: false, diagnostics: [id === undefined ? missing(['id']) : invalid(['id'], checks.sceneId.expected, id)] };
}

/** Project-relative paths are `/`-separated everywhere; Windows is not. */
function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}
