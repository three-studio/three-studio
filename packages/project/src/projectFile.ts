import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ENGINE_VERSION,
  PROJECT_FILE_NAME,
  decodeProjectFile,
  decodeProjectSettings,
  formatDiagnostics,
  type CoreRegistries,
  type ProjectFile,
  type SettingsValues,
} from '@three-studio/core';
import { atomicWrite } from './atomicWrite';

export class ProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectError';
  }
}

/**
 * Reads `project.json` and decodes it, and does nothing else: nothing is filled
 * in, converted or written back. Refused with its diagnostics — the file, then
 * each field and its fault — when it is of another format or malformed.
 *
 * Every door to a project comes through here first — opening it, saving or
 * reading a scene, changing its settings — so an older project is refused
 * before any scene of it is read, and refused the same way whichever door it
 * was.
 */
export async function readProject(projectPath: string): Promise<ProjectFile> {
  const file = join(projectPath, PROJECT_FILE_NAME);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    throw new ProjectError(`No ${PROJECT_FILE_NAME} found in "${projectPath}".`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProjectError(`${PROJECT_FILE_NAME} is not valid JSON.`);
  }

  const decoded = decodeProjectFile(parsed);
  if (!decoded.ok) throw new ProjectError(formatDiagnostics(file, decoded.diagnostics));
  return decoded.value;
}

/**
 * The project's settings, read by the settings this build registers: a value
 * its setting refuses refuses the project, with the file and the setting's
 * place, as any other fault of `project.json` does. Not in `readProject`,
 * which every door runs and most without registries: read where a project is
 * opened, exported and launched, the doors that act on its settings.
 */
export function projectSettings(registries: CoreRegistries, projectPath: string, project: ProjectFile): SettingsValues {
  const decoded = decodeProjectSettings(registries, project.settings);
  if (!decoded.ok) throw new ProjectError(formatDiagnostics(join(projectPath, PROJECT_FILE_NAME), decoded.diagnostics));
  return decoded.value;
}

/**
 * Writes the project file back, whole or not at all, like a scene.
 *
 * Private, and reachable only from inside `updateQueue`: a second door to
 * this file is a second way past the queue, and the queue is the only thing
 * stopping two windows from losing each other's work.
 *
 * Stamps `engineVersion` on the way, because this is the one place the file is
 * written and the field claims to name the build that last wrote it. Only
 * `createProject` ever set it, so what it actually named was the build that
 * created the project — which says nothing about the bytes you are reading
 * when one turns up broken, and that is the whole of what it is for.
 *
 * The caller's object is stamped too, rather than a copy being written: the
 * object goes straight back to the renderer, and a window showing one version
 * while the file on disk says another is a worse answer than no version.
 */
async function writeProject(projectPath: string, project: ProjectFile): Promise<void> {
  project.engineVersion = ENGINE_VERSION;
  await atomicWrite(join(projectPath, PROJECT_FILE_NAME), JSON.stringify(project, null, 2));
}

/** Reads `project.json`, changes it, and writes it back; see `updateQueue`. */
export type UpdateProject = (
  change: (project: ProjectFile) => ProjectFile | Promise<ProjectFile>,
) => Promise<ProjectFile>;

/**
 * The one way an open project's file is changed: read, changed and written
 * back, with nothing else getting in between.
 *
 * A project has N editor windows on it — one per scene — and any of them can
 * set the start scene, delete a scene or save settings. Each of those is a
 * read, a decision and a write with `await`s between them, so two running at
 * once interleave at every one of those points and the second write is built
 * on what the first one read. One window setting the start scene while another
 * saves rendering settings loses whichever landed first, in silence, and the
 * window that lost goes on showing its own change until it is reloaded.
 *
 * A queue and not a lock file, because the main process is this file's only
 * writer: `createProject` writes it into a directory that did not exist a
 * moment ago, and every write after that comes through here. One per open
 * project, which is one per process: the session never holds two.
 *
 * What a change answers is what is written. Answering the object it was handed
 * means nothing moved and nothing is written: a delete that does not touch the
 * start scene must not put a project in someone's diff.
 */
export function updateQueue(projectPath: string): UpdateProject {
  /** The tail of the queue. Never rejects; see below. */
  let writes: Promise<unknown> = Promise.resolve();

  return (change) => {
    const result = writes.then(async () => {
      const project = await readProject(projectPath);
      const updated = await change(project);
      if (updated !== project) await writeProject(projectPath, updated);
      return updated;
    });
    // What the next caller waits on must not be allowed to reject, or one change
    // that threw — a setting refused, a last scene refused — would take down
    // every change queued behind it.
    writes = result.catch(() => undefined);
    return result;
  };
}
