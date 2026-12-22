import { describe, expect, it } from 'vitest';
import { createSession } from '../src/main/session';

/*
 * What the main process remembers between calls, and the refusals built on it.
 *
 * These rules lived in `ipc.ts`, behind `import { ipcMain } from 'electron'`,
 * and nothing exercised them: the file had no test at all, and none of the
 * refusals below had ever been run outside a real app. They are the whole of
 * what stands between a renderer and a path of its own choosing.
 */

describe('the open project', () => {
  it('refuses to name one when none is open', () => {
    const session = createSession();

    expect(() => session.requireProject()).toThrow('No project is open.');
    expect(session.project()).toBeNull();
  });

  it('hands back the one that was opened', () => {
    const session = createSession();
    session.adopt('/projects/Races');

    expect(session.requireProject()).toBe('/projects/Races');
    expect(session.project()).toBe('/projects/Races');
  });

  it('refuses again once it is released, and hands over the one it held', () => {
    // The refusal that matters more than the answer: a request arriving after
    // the project closed must not be resolved against the one before it.
    const session = createSession();
    session.adopt('/projects/Races');

    expect(session.release()).toBe('/projects/Races');
    expect(() => session.requireProject()).toThrow('No project is open.');
    expect(session.release()).toBeNull();
  });

  it('follows the last project opened', () => {
    const session = createSession();
    session.adopt('/projects/Races');
    session.adopt('/projects/Platformer');

    expect(session.requireProject()).toBe('/projects/Platformer');
  });

  it('is each session\'s own', () => {
    createSession().adopt('/projects/Races');

    expect(createSession().project()).toBeNull();
  });
});

describe('unsaved work', () => {
  it('is not claimed for a window nobody has spoken for', () => {
    expect(createSession().isDirty(9001)).toBe(false);
  });

  it('answers per window, which is the whole reason it is a map', () => {
    // One boolean was enough with one editor window. With two it named
    // whichever renderer spoke last, so the close guard would throw away
    // another window's work or block this one over a document it does not hold.
    const session = createSession();
    session.setDirty(1, true);
    session.setDirty(2, false);

    expect(session.isDirty(1)).toBe(true);
    expect(session.isDirty(2)).toBe(false);
  });

  it('forgets a window that is gone', () => {
    // A `webContents.id` is not reused within a run, but a window reloaded onto
    // another scene comes back through here — and coming back dirty would block
    // its own close over a document it no longer holds.
    const session = createSession();
    session.setDirty(3, true);
    session.forgetWindow(3);

    expect(session.isDirty(3)).toBe(false);
  });
});

describe('the folders this session produced', () => {
  it('refuses one it never handed back, then accepts it once exported to', () => {
    // The renderer naming a path and the main process opening it in the file
    // manager is a hole. This is the token that closes it.
    const session = createSession();
    expect(session.wasExported('/builds/Races')).toBe(false);

    session.noteExport('/builds/Races');
    expect(session.wasExported('/builds/Races')).toBe(true);
  });

  it('compares the whole path, not a prefix of it', () => {
    // `startsWith` here would hand back the parent of every export, and the
    // parent of a build folder is usually somebody's home directory.
    const session = createSession();
    session.noteExport('/builds/Races');

    expect(session.wasExported('/builds')).toBe(false);
    expect(session.wasExported('/builds/Races/dist')).toBe(false);
  });
});

describe('the screenshots this session saved', () => {
  const saved = '/projects/Races/Screenshots/Level 1 — iPhone · Safari — 2026-10-01 at 14.32.05.png';

  it('refuses a file it never saved, then accepts it once saved', () => {
    const session = createSession();
    expect(session.wasScreenshot(saved)).toBe(false);

    session.noteScreenshot(saved);
    expect(session.wasScreenshot(saved)).toBe(true);
  });

  it('accepts that file alone, never its folder', () => {
    // *Show in Finder* on a folder would open whatever the renderer named.
    const session = createSession();
    session.noteScreenshot(saved);

    expect(session.wasScreenshot('/projects/Races/Screenshots')).toBe(false);
    expect(session.wasScreenshot('/projects/Races/Screenshots/other.png')).toBe(false);
  });

  it('is kept apart from the folders exports wrote', () => {
    const session = createSession();
    session.noteExport('/builds/Shots');

    expect(session.wasScreenshot('/builds/Shots')).toBe(false);
  });
});
