import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_FILE_NAME, type AssetDelta } from '@three-studio/core';
import { createProject, type ProjectHost } from '@three-studio/project';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createSession, type Session } from '../src/main/session';
import { builtInRegistries } from './registries';

/** What every project a session opens is given: these open none that exports. */
const host: ProjectHost = { registries: builtInRegistries(), playerRoots: [], onAssetsChanged: () => undefined };

/*
 * What the main process remembers between calls, and the refusals built on it.
 *
 * These rules lived in `ipc.ts`, behind `import { ipcMain } from 'electron'`,
 * and nothing exercised them: the file had no test at all, and none of the
 * refusals below had ever been run outside a real app. They are the whole of
 * what stands between a renderer and a path of its own choosing.
 */

const folder = (): Promise<string> => mkdtemp(join(tmpdir(), 'studio-session-'));

/** A project on disk that no session has opened, by its path. */
const onDisk = async (name: string): Promise<string> => (await createProject(host, name, await folder())).path;

describe('the open project', () => {
  it('refuses to name one when none is open', () => {
    const session = createSession(host);

    expect(() => session.requireProject()).toThrow('No project is open.');
    expect(session.project()).toBeNull();
  });

  it('holds the one that was opened, or made', async () => {
    const session = createSession(host);
    const path = await onDisk('Races');

    expect((await session.open(path)).path).toBe(path);
    expect(session.requireProject().path).toBe(path);

    const made = await session.create('Platformer', await folder());
    expect(session.project()).toBe(made);
  });

  it('is the same one for every window of its folder, however the folder is written', async () => {
    // One object per project is one queue writing `project.json`: a second one
    // would let two windows lose each other's change.
    const session = createSession(host);
    const path = await onDisk('Races');
    const first = await session.open(path);

    expect(await session.open(path)).toBe(first);
    expect(await session.open(`${path}/scenes/..`)).toBe(first);
  });

  it('is one object even when two windows open the folder at once', async () => {
    const session = createSession(host);
    const path = await onDisk('Races');

    const [first, second] = await Promise.all([session.open(path), session.open(path)]);

    expect(second).toBe(first);
    expect(session.requireProject()).toBe(first);
  });

  it('gives way to another folder', async () => {
    const session = createSession(host);
    await session.open(await onDisk('Races'));
    const platformer = await onDisk('Platformer');

    await session.open(platformer);

    expect(session.requireProject().path).toBe(platformer);
  });

  it('stays, when what was asked for does not open', async () => {
    const session = createSession(host);
    const races = await session.open(await onDisk('Races'));
    const broken = await onDisk('Broken');
    await writeFile(join(broken, PROJECT_FILE_NAME), '{', 'utf8');

    await expect(session.open(broken)).rejects.toThrow('is not valid JSON');

    expect(session.requireProject()).toBe(races);
  });

  it('refuses again once it is released, and hands over the one it held', async () => {
    // The refusal that matters more than the answer: a request arriving after
    // the project closed must not be resolved against the one before it.
    const session = createSession(host);
    const races = await session.open(await onDisk('Races'));

    expect(session.release()).toBe(races);
    expect(() => session.requireProject()).toThrow('No project is open.');
    expect(session.release()).toBeNull();
  });
});

describe('what a project tells of its assets', () => {
  it('is passed on while it is the one held, and to nobody once it is replaced or released', async () => {
    // A copy finishing late in a project just closed would otherwise be applied
    // to the next one's assets, by every window showing them.
    const told: AssetDelta[] = [];
    const session = createSession({ ...host, onAssetsChanged: (delta) => told.push(delta) });
    const races = await session.open(await onDisk('Races'));
    await races.listAssets();
    await races.createAssetFolder('props');
    expect(told).toMatchObject([{ number: 2, folders: expect.arrayContaining(['props']) }]);

    const made = await session.create('Platformer', await folder());
    await races.createAssetFolder('walls');
    expect(told).toHaveLength(1);

    await made.listAssets();
    await made.createAssetFolder('props');
    expect(told).toHaveLength(2);
    session.release();
    await made.createAssetFolder('walls');
    expect(told).toHaveLength(2);
  });
});

describe('a look at the folder of the open project', () => {
  it('answers what it holds, for the windows to follow', async () => {
    const session = createSession(host);
    expect(await session.rescan()).toBeNull();

    const races = await session.open(await onDisk('Races'));
    const file = join(races.path, PROJECT_FILE_NAME);
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), name: 'Rallies' }), 'utf8');

    expect((await session.rescan())?.project.name).toBe('Rallies');
  });

  it('is news to nobody once its project was left', async () => {
    const session = createSession(host);
    await session.open(await onDisk('Races'));

    const looking = session.rescan();
    session.release();
    expect(await looking).toBeNull();
  });

  // Half-merged by git, say: every window goes on with what it had, and the
  // next door that reads the file refuses it with its faults.
  it('that finds a project.json this build does not read is logged, and followed by nobody', async () => {
    const session = createSession(host);
    const races = await session.open(await onDisk('Races'));
    await writeFile(join(races.path, PROJECT_FILE_NAME), '<<<<<<< HEAD', 'utf8');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());

    expect(await session.rescan()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('an import a window has open', () => {
  /** The id of an import of one file from the author's disk, opened into the project the session holds. */
  async function importing(session: Session): Promise<string> {
    const source = join(await folder(), 'brick.png');
    await writeFile(source, 'pixels', 'utf8');
    return (await session.requireProject().openImport([source], '')).sessionId;
  }

  it('goes with its project, replaced or released', async () => {
    // Its dialog went with its window. Committed after that, it would write
    // into a project nobody shows, on the word of a list nobody sees.
    const session = createSession(host);
    const path = await onDisk('Races');
    const commit = (id: string) => session.requireProject().commitImport(id, []);

    await session.open(path);
    const replaced = await importing(session);
    await session.open(await onDisk('Other'));
    await expect(commit(replaced)).rejects.toThrow('That import is no longer open.');

    await session.open(path);
    await expect(commit(replaced)).rejects.toThrow('That import is no longer open.');

    const released = await importing(session);
    session.release();
    await session.open(path);
    await expect(commit(released)).rejects.toThrow('That import is no longer open.');
  });
});

describe('unsaved work', () => {
  it('is not claimed for a window nobody has spoken for', () => {
    expect(createSession(host).isDirty(9001)).toBe(false);
  });

  it('answers per window, which is the whole reason it is a map', () => {
    // One boolean was enough with one editor window. With two it named
    // whichever renderer spoke last, so the close guard would throw away
    // another window's work or block this one over a document it does not hold.
    const session = createSession(host);
    session.setDirty(1, true);
    session.setDirty(2, false);

    expect(session.isDirty(1)).toBe(true);
    expect(session.isDirty(2)).toBe(false);
  });

  it('forgets a window that is gone', () => {
    // A `webContents.id` is not reused within a run, but a window reloaded onto
    // another scene comes back through here — and coming back dirty would block
    // its own close over a document it no longer holds.
    const session = createSession(host);
    session.setDirty(3, true);
    session.forgetWindow(3);

    expect(session.isDirty(3)).toBe(false);
  });
});

describe('the folders this session produced', () => {
  it('refuses one it never handed back, then accepts it once exported to', () => {
    // The renderer naming a path and the main process opening it in the file
    // manager is a hole. This is the token that closes it.
    const session = createSession(host);
    expect(session.wasExported('/builds/Races')).toBe(false);

    session.noteExport('/builds/Races');
    expect(session.wasExported('/builds/Races')).toBe(true);
  });

  it('compares the whole path, not a prefix of it', () => {
    // `startsWith` here would hand back the parent of every export, and the
    // parent of a build folder is usually somebody's home directory.
    const session = createSession(host);
    session.noteExport('/builds/Races');

    expect(session.wasExported('/builds')).toBe(false);
    expect(session.wasExported('/builds/Races/dist')).toBe(false);
  });
});

describe('the screenshots this session saved', () => {
  const saved = '/projects/Races/Screenshots/Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png';

  it('refuses a file it never saved, then accepts it once saved', () => {
    const session = createSession(host);
    expect(session.wasScreenshot(saved)).toBe(false);

    session.noteScreenshot(saved);
    expect(session.wasScreenshot(saved)).toBe(true);
  });

  it('accepts that file alone, never its folder', () => {
    // *Show in Finder* on a folder would open whatever the renderer named.
    const session = createSession(host);
    session.noteScreenshot(saved);

    expect(session.wasScreenshot('/projects/Races/Screenshots')).toBe(false);
    expect(session.wasScreenshot('/projects/Races/Screenshots/other.png')).toBe(false);
  });

  it('is kept apart from the folders exports wrote', () => {
    const session = createSession(host);
    session.noteExport('/builds/Shots');

    expect(session.wasScreenshot('/builds/Shots')).toBe(false);
  });
});
