import { fixedId } from '@three-studio/core';
import { BrowserWindow, dialog } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWindows, type Windows } from '../src/main/windows';

/*
 * Another project opened over the one on screen, by the window table itself.
 *
 * The rules are `windowPolicy`'s, tested on plain data; what broke is how they
 * are carried out. A window stands in for Electron's that closes the way its
 * own do: asked, it raises `close` there and then, and goes a moment later,
 * once its page has been told. Read straight after the call it still looked
 * open, so the project that was picked was never opened.
 */
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const open = new Set<FakeWindow>();
  let made = 0;

  class FakeWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), {
      id: (made += 1),
      setWindowOpenHandler: () => undefined,
    });

    constructor(private readonly options: { webPreferences: { additionalArguments: string[] } }) {
      super();
      open.add(this);
    }

    static getAllWindows = () => [...open];
    /** The role it was made with, which nothing else of a window says. */
    getTitle = () => this.options.webPreferences.additionalArguments[0];
    isDestroyed = () => !open.has(this);
    loadFile = () => Promise.resolve();
    focus = () => undefined;
    getBounds = () => ({ x: 0, y: 0, width: 1600, height: 1000 });
    setBounds = () => undefined;

    close(): void {
      let kept = false;
      this.emit('close', { preventDefault: () => (kept = true) });
      if (!kept) setTimeout(() => this.destroy(), 0);
    }

    destroy(): void {
      if (open.delete(this)) this.emit('closed');
    }
  }

  return {
    app: { isPackaged: true, on: () => undefined, quit: vi.fn() },
    BrowserWindow: FakeWindow,
    dialog: { showMessageBoxSync: vi.fn() },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 3000, height: 2000 } }) },
    shell: {},
  };
});

const CANCEL = 0;
const DISCARD = 1;

/** A window table on one project, in two windows; `dirty` holds the ids of the windows with unsaved work. */
async function twoWindows() {
  const dirty = new Set<number>();
  const onProjectLeft = vi.fn();
  const onEditorFocus = vi.fn();
  const windows = createWindows({
    session: { isDirty: (id) => dirty.has(id), forgetWindow: (id) => void dirty.delete(id) },
    onProjectLeft,
    onEditorFocus,
  });
  await windows.openEditor('/projects/First');
  windows.openSceneWindow(fixedId('scene', 'boss'));
  return { windows, dirty, onProjectLeft, onEditorFocus };
}

const projects = (windows: Windows) => windows.editorContents().map(({ id }) => windows.projectOf(id));
const roles = () => BrowserWindow.getAllWindows().map((win) => win.getTitle());

afterEach(() => {
  for (const win of BrowserWindow.getAllWindows()) win.destroy();
});

describe('another project opened over this one', () => {
  it('opens once every window of the first has gone, with no launcher in between', async () => {
    const { windows, onProjectLeft } = await twoWindows();

    expect(await windows.openEditor('/projects/Second')).not.toBeNull();

    expect(projects(windows)).toEqual(['/projects/Second']);
    expect(roles()).toEqual(['--studio-role=editor']);
    expect(onProjectLeft).toHaveBeenCalledTimes(1);
    expect(windows.isTransitioning()).toBe(false);
  });

  it('does not when a window’s person says no at its unsaved-changes prompt', async () => {
    const { windows, dirty, onProjectLeft } = await twoWindows();
    const [, second] = windows.editorContents();
    if (second) dirty.add(second.id);
    vi.mocked(dialog.showMessageBoxSync).mockReturnValue(CANCEL);

    expect(await windows.openEditor('/projects/Second')).toBeNull();

    // The window before it had nothing to lose, and went.
    expect(projects(windows)).toEqual(['/projects/First']);
    expect(onProjectLeft).not.toHaveBeenCalled();
    // Or closing the last window would no longer quit the app.
    expect(windows.isTransitioning()).toBe(false);
  });

  it('opens when they say to discard it', async () => {
    const { windows, dirty } = await twoWindows();
    for (const { id } of windows.editorContents()) dirty.add(id);
    vi.mocked(dialog.showMessageBoxSync).mockReturnValue(DISCARD);

    await windows.openEditor('/projects/Second');

    expect(projects(windows)).toEqual(['/projects/Second']);
  });

  it('is the first asked for, when a second is while the windows are closing', async () => {
    const { windows } = await twoWindows();

    const [first, second] = await Promise.all([windows.openEditor('/projects/Second'), windows.openEditor('/projects/Third')]);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    // One project at a time: the main serves the assets of one folder.
    expect(projects(windows)).toEqual(['/projects/Second']);
  });
});

describe('a window coming back to the front', () => {
  it('says so when it is an editor’s, each time, and not when it is the launcher', async () => {
    const { windows, onEditorFocus } = await twoWindows();
    expect(onEditorFocus).not.toHaveBeenCalled();

    // Closing the test before's windows opened a launcher, which is still there.
    const editors = BrowserWindow.getAllWindows().filter((win) => win.getTitle() === '--studio-role=editor');
    for (const win of editors) win.emit('focus');
    editors[0]?.emit('focus');
    expect(onEditorFocus).toHaveBeenCalledTimes(3);

    windows.openLauncher().emit('focus');
    expect(onEditorFocus).toHaveBeenCalledTimes(3);
  });
});
