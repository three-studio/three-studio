import { join } from 'node:path';
import { BrowserWindow, app, dialog, screen, shell } from 'electron';
import type { SceneId } from '@three-studio/core';
import type { WindowRole } from '@three-studio/host-api';
import type { Session } from './session';
import {
  isSceneOpenElsewhere,
  leftWithNothing,
  needsDiscardPrompt,
  opensInBrowser,
  placeBeside,
  planOpenEditor,
  planSceneWindow,
  planSwitchScene,
  windowChrome,
  type OpenScene,
} from './windowPolicy';

/**
 * The windows, and the rules that move between them.
 *
 * A launcher that picks a project, and one editor window per open scene, rather
 * than one window switching views. Unity, Unreal and Godot all do this, and the
 * reason is not cosmetic: an editor window owns a GPU device, a physics world
 * and a dock layout, and destroying the window is the only teardown that cannot
 * be forgotten. The single-window design kept that renderer alive across project
 * switches, which made a leak in it permanent.
 *
 * **All editor windows share one project.** The main process serves the asset
 * protocol from a single root, so a second project would have to be a second
 * process; opening one closes the windows of the first, prompt by prompt.
 */

const isDev = !app.isPackaged;

/**
 * A window as whatever speaks to one needs it: an id, and a way in. Electron's
 * `WebContents` is one, and so is a plain object, which is why a handler that
 * tells the windows something is tested without Electron.
 */
export interface Sender {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, value: unknown): void;
}

/**
 * The window table: the windows, the rules that move between them, the native
 * dialogs they parent, and the file manager. Whoever asks for something is
 * named by its contents' id, `from`: with several windows open there is no such
 * thing as "the editor".
 */
export interface Windows {
  /** Opens the picker, or brings it forward. */
  openLauncher(): BrowserWindow;
  /**
   * Opens a project, on one scene, in one window.
   *
   * Three cases, and they are what makes a set of windows behave like a set
   * rather than a pile: the scene is already open somewhere, so focus it; another
   * project is open, so take its windows down first; or there is a window to
   * build.
   *
   * @returns `null` when a window of the other project stayed — its person said
   *   no at its unsaved-changes prompt — and while the app is already on its way
   *   to another project: the first one asked for goes on.
   */
  openEditor(projectPath: string, sceneId?: SceneId): Promise<BrowserWindow | null>;
  /**
   * Opens a scene of the project already open, in a window of its own.
   *
   * What "Open in New Window" reaches. Focuses the window that has it rather than
   * building a second one onto the same file.
   */
  openSceneWindow(sceneId: SceneId): BrowserWindow | null;
  /**
   * Brings forward the window that shows a scene, other than the one asking.
   *
   * What a window asks before it switches: a scene shown elsewhere is a focus and
   * nothing else, so the asking window does not first save its prefabs or ask
   * about its unsaved work for a scene it will not show.
   *
   * @returns `true` when another window shows the scene, now in front.
   */
  focusScene(from: number, sceneId: SceneId): boolean;
  /**
   * Claims a scene for the window asking, which then shows it in place.
   *
   * The window used to be reloaded onto the scene, behind a native prompt about
   * its unsaved work: a fresh renderer was the teardown nobody could forget to
   * write, for about a second of empty window. The window's documents now leave
   * nothing behind when another replaces them, so the window switches itself,
   * after asking its own Save / Don't Save / Cancel, which a native prompt here
   * could not offer: it cannot save. What is left here is the rule that two
   * windows never show one scene, checked again at the last moment, since the
   * window asked and read the file in between.
   *
   * The URL keeps the scene (`sceneQuery`), rewritten by the window, so a reload
   * — in development, or after a crash — reopens where the window was.
   *
   * @returns `false` when another window shows the scene: that one comes forward.
   */
  switchScene(from: number, sceneId: SceneId): boolean;
  /**
   * Records which scene a window is on: the one it settled on, from its own
   * `project:open`, and the copy a Save As moved it onto.
   *
   * The main process cannot work out the first: a window opened without a scene
   * id follows the project's start scene, and resolving that means reading the
   * project file the renderer has just read. The second changes a window's scene
   * in place, as a switch does, so this call is the only way the table hears of it. Before
   * it did, the table kept the original: opening the copy from another window
   * built a second window onto it, and deleting it from there was allowed.
   */
  noteScene(from: number, sceneId: SceneId): void;
  /** True when a scene is open in a window other than the one asking. See `windowPolicy`. */
  isSceneOpenElsewhere(from: number, sceneId: SceneId): boolean;
  /**
   * The folder of the project a window was opened for; `null` for the launcher
   * and for a window that has gone. What `project:open` opens: a window is never
   * asked which project it is on.
   */
  projectOf(from: number): string | null;
  /** Every editor window, for telling them all that something has changed. */
  editorContents(): readonly Sender[];

  /** Whether the app is between projects; see `transitioning`. */
  isTransitioning(): boolean;
  /**
   * Says the application is leaving on purpose.
   *
   * `app.exit()` skips `before-quit`, so a deliberate exit still ran the close
   * handlers with `quitting` false — and every headless check ended by opening a
   * launcher window a few milliseconds before the process died. Harmless when the
   * process really does die, and a window left behind on a screen when it does
   * not.
   */
  beginQuit(): void;

  /** What the person picked in an open dialog, on the window asking; empty when it was dismissed. */
  pickPaths(from: number, options: Electron.OpenDialogOptions): Promise<readonly string[]>;
  /**
   * The folder the person picked, in a dialog on the window asking; `null` when
   * it was dismissed. Under the smoke harness, no dialog: the folder offered, as
   * for a path saved.
   */
  pickFolder(from: number, options: Electron.OpenDialogOptions): Promise<string | null>;
  /**
   * Where the person chose to save, in a dialog on the window asking; `null`
   * when it was dismissed.
   *
   * Under the smoke harness, no dialog: the path offered, so that a run saves
   * into its scratch copy of a project.
   */
  pickSavePath(from: number, options: Electron.SaveDialogOptions): Promise<string | null>;
  /**
   * The button the person pressed in a message box on the window asking, by its
   * index. Under the smoke harness, the cancel button: what a box asks about is
   * not undone, and a headless check has nobody to ask.
   */
  ask(from: number, options: Electron.MessageBoxOptions): Promise<number>;
  /** Shows a file in the system's file manager. */
  showItemInFolder(path: string): void;
}

export interface WindowsOptions {
  /** Which windows hold unsaved work: asked before one closes, and told once it has gone. */
  session: Pick<Session, 'isDirty' | 'forgetWindow'>;
  /**
   * What has to happen when the project's last editor window closes.
   *
   * That is what "the project closes" means, whatever the reason: Close Project,
   * which is `window.close()`; another project replacing it, which closes every
   * window first; the app quitting. This is the one place all three pass
   * through.
   */
  onProjectLeft: () => void;
  /**
   * What has to happen when an editor window regains focus: its person may come
   * back from another program that wrote in the project's folder.
   */
  onEditorFocus: () => void;
}

/**
 * One open scene, in one window.
 *
 * The three fields the rules read are `OpenScene`, in `windowPolicy.ts`, and
 * they are read from there: what the rules decide, this carries out, and the
 * plans they answer with hand this whole entry back — window included.
 *
 * `sceneId` is null until the renderer says which scene it settled on: a window
 * opened without one lands on the project's start scene, and only the
 * renderer's `project:open` resolves which that is. `noteScene` fills it in,
 * and moves it after a Save As and a switch, which put a window on another
 * scene in place — it is what makes "open a scene that is already open" focus
 * a window rather than build a second one onto the same file.
 */
interface Editor extends OpenScene {
  win: BrowserWindow;
  /** Set once the user has confirmed discarding this window's unsaved work. */
  allowClose: boolean;
}

/**
 * Whether the harness is driving, in which case no one can answer a modal.
 *
 * Truthiness rather than presence, which is how the variable is read
 * everywhere else here: `STUDIO_SMOKE=` is a shell saying "not this run".
 */
function smokeTest(): boolean {
  return Boolean(process.env['STUDIO_SMOKE']);
}

interface WindowOptions {
  role: WindowRole;
  projectPath?: string;
  /** Id of the scene the window opens on; see `sceneQuery`. */
  sceneId?: SceneId | undefined;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  resizable?: boolean;
}

/**
 * The scene travels in the URL, while the role and the project travel in argv.
 *
 * `webContents.reload()` replays the same `additionalArguments`, so argv can
 * only carry what is fixed for the life of the window. Role and project are;
 * the scene is exactly the thing that changes. A query string survives a reload
 * and can be replaced without one.
 */
function sceneQuery(sceneId: SceneId | undefined): Record<string, string> {
  return sceneId === undefined ? {} : { scene: sceneId };
}

function loadShell(win: BrowserWindow, sceneId: SceneId | undefined): void {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  const query = new URLSearchParams(sceneQuery(sceneId)).toString();

  if (isDev && devServerUrl) {
    void win.loadURL(query === '' ? devServerUrl : `${devServerUrl}?${query}`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      query: sceneQuery(sceneId),
    });
  }
}

function createWindow(options: WindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    width: options.width,
    height: options.height,
    minWidth: options.minWidth,
    minHeight: options.minHeight,
    resizable: options.resizable ?? true,
    show: false,
    backgroundColor: '#1b1b1b',
    autoHideMenuBar: true,
    // A title bar the page draws around the traffic lights on macOS, and the
    // system's own frame on Windows and Linux. The rules are in `windowChrome`.
    ...windowChrome(process.platform, options.role),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Editor state is worthless if the GPU process throttles in the background
      // while a build or a bake is running.
      backgroundThrottling: false,
      // Read by the preload before the first render; see `WindowRole`. The
      // harness's switch too (`StudioBridge.smoke`): it is fixed for the life
      // of the window, which is what argv may carry.
      additionalArguments: [
        `--studio-role=${options.role}`,
        ...(options.projectPath === undefined ? [] : [`--studio-project=${options.projectPath}`]),
        ...(smokeTest() ? ['--studio-smoke'] : []),
      ],
    },
  });

  // Under the harness a window comes up without taking the focus. A run opens
  // dozens of them while the person goes on working: each would take the
  // keyboard from what they are typing in, and a key landing in the editor runs
  // its shortcut on the scene being measured.
  win.once('ready-to-show', () => (smokeTest() ? win.showInactive() : win.show()));

  if (isDev) {
    // Renderer logs are invisible from the terminal otherwise, which makes
    // "the window is blank" impossible to diagnose without opening devtools.
    win.webContents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      console.log(`[renderer:${level}] ${message}  (${sourceId}:${lineNumber})`);
    });
    win.webContents.on('did-fail-load', (_e, code, description, url) => {
      console.error(`[renderer] failed to load ${url}: ${description} (${code})`);
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      console.error('[renderer] process gone:', details.reason);
    });
  }

  // Nothing in this app should navigate away or open a window: project assets
  // and user scripts are served through dedicated custom protocols instead. A
  // web link goes to the system browser; any other is dropped (`opensInBrowser`).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL();
    if (current && new URL(url).origin !== new URL(current).origin) {
      event.preventDefault();
      if (opensInBrowser(url)) void shell.openExternal(url);
    }
  });

  loadShell(win, options.sceneId);
  return win;
}

/** The one prompt that stands between a closing window's unsaved work and losing it. */
function confirmDiscard(win: BrowserWindow, detail: string): boolean {
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    buttons: ['Cancel', 'Discard Changes'],
    defaultId: 0,
    cancelId: 0,
    // The window's, not the scene's: the flag this reads is everything the
    // window would lose — the scene's edits, set aside under Prefab Mode or
    // not, and any open prefab's. "This scene has unsaved changes." was wrong
    // whenever only a prefab was.
    message: 'This window has unsaved changes.',
    detail,
  });
  return choice === 1;
}

/** The smallest an editor window may be; see `placeBeside`, which keeps to it too. */
const EDITOR_MINIMUM = { width: 1100, height: 680 };

/** The windows, made once by the main's root, for as long as the app runs. */
export function createWindows({ session, onProjectLeft, onEditorFocus }: WindowsOptions): Windows {
  let launcher: BrowserWindow | null = null;
  const editors: Editor[] = [];
  /** Set from `before-quit`, so a closing window does not reopen the launcher. */
  let quitting = false;
  /**
   * True while every editor window is being taken down to open another project.
   *
   * There is a moment with no window at all in the middle of that, because a
   * close may still be cancelled at the unsaved-changes prompt and so has to
   * finish before the replacement is built. Without this flag `window-all-closed`
   * would see that moment and quit the application half way through.
   */
  let transitioning = false;

  app.on('before-quit', () => {
    quitting = true;
  });

  /**
   * Says what happened to a window, in development.
   *
   * Window lifecycle is the one part of this application with no trace anywhere:
   * a window that closed itself and a window the tooling killed look identical,
   * and telling them apart by hand has already cost an afternoon. One line each
   * makes a log answer the question.
   */
  function trace(what: string): void {
    if (isDev) console.log(`[windows] ${what} (editors: ${editors.length})`);
  }

  function editorFor(from: number): Editor | undefined {
    return editors.find((entry) => entry.contentsId === from);
  }

  /** The window a call came from, which the dialogs it asks for belong to; none once it has gone. */
  function windowOf(from: number): BrowserWindow | undefined {
    return launcher?.webContents.id === from ? launcher : editorFor(from)?.win;
  }

  /** The two exclusions every "is anything left" question has to allow for. */
  function flags(): { quitting: boolean; transitioning: boolean } {
    return { quitting, transitioning };
  }

  function noteScene(from: number, sceneId: SceneId): void {
    const entry = editorFor(from);
    if (!entry || entry.sceneId === sceneId) return;
    // Only when the scene changes, so a window reopening on its own scene adds
    // nothing to the log, and one opened on the start scene says which.
    trace(`editor now on ${sceneId}, was ${entry.sceneId ?? 'the start scene'}`);
    entry.sceneId = sceneId;
  }

  function openLauncher(): BrowserWindow {
    if (launcher) {
      launcher.focus();
      return launcher;
    }

    const win = createWindow({
      role: 'launcher',
      width: 940,
      height: 600,
      minWidth: 860,
      minHeight: 560,
      // A picker has one job and one good size. Letting it be stretched only ever
      // produces a worse version of itself.
      resizable: false,
    });
    launcher = win;

    trace('launcher opened');

    win.on('closed', () => {
      launcher = null;
      trace('launcher closed');
      // Closing the picker quits, on every platform including macOS, where the
      // convention would be to stay resident. Asked for explicitly: there is
      // nothing left to come back to, and an app with no window and no dock menu
      // reads as a hang.
      if (leftWithNothing(editors.length, flags())) app.quit();
    });

    return win;
  }

  async function openEditor(projectPath: string, sceneId?: SceneId): Promise<BrowserWindow | null> {
    if (transitioning) return null;
    const plan = planOpenEditor(editors, projectPath, sceneId);
    if (plan.do === 'focus') {
      plan.entry.win.focus();
      return plan.entry.win;
    }
    if (plan.do === 'build') return createEditor(projectPath, sceneId);

    // Another project. Every window has to go, and any of them may still say no
    // at its unsaved-changes prompt — so nothing is built until they have all
    // actually gone. The flag stands until the next window is there: the app
    // quits when its last one closes, and that is what is happening here.
    transitioning = true;
    try {
      return (await closeAllEditors()) ? createEditor(projectPath, sceneId) : null;
    } finally {
      transitioning = false;
    }
  }

  function openSceneWindow(sceneId: SceneId): BrowserWindow | null {
    const plan = planSceneWindow(editors, sceneId);
    if (plan.do === 'nothing') return null;
    if (plan.do === 'focus') {
      plan.entry.win.focus();
      return plan.entry.win;
    }
    return createEditor(plan.projectPath, sceneId);
  }

  function createEditor(projectPath: string, sceneId?: SceneId): BrowserWindow {
    const win = createWindow({
      role: 'editor',
      projectPath,
      sceneId,
      width: 1600,
      height: 1000,
      minWidth: EDITOR_MINIMUM.width,
      minHeight: EDITOR_MINIMUM.height,
    });
    // Captured now: `closed` fires after the webContents is gone, and the
    // unsaved-state table has to be purged by the id it was filled under.
    const entry: Editor = {
      win,
      projectPath,
      sceneId: sceneId ?? null,
      contentsId: win.webContents.id,
      allowClose: false,
    };
    editors.push(entry);

    // Offset from the window it was opened beside, so a second scene does not
    // land exactly on top of the first and look like nothing happened — and sized
    // to fit what the screen has left, or the system puts it back on top.
    const beside = editors.at(-2)?.win.getBounds();
    if (beside) {
      win.setBounds(placeBeside(beside, screen.getDisplayMatching(beside).workArea, EDITOR_MINIMUM));
    }
    trace(`editor opened on ${sceneId ?? 'the start scene'}`);

    win.on('focus', onEditorFocus);

    win.on('close', (event) => {
      if (mayClose(entry)) return;
      event.preventDefault();

      if (confirmDiscard(win, 'Closing now discards them.')) {
        entry.allowClose = true;
        win.close();
      }
    });

    win.on('closed', () => {
      const index = editors.indexOf(entry);
      if (index >= 0) editors.splice(index, 1);
      session.forgetWindow(entry.contentsId);
      trace(`editor closed on ${entry.sceneId ?? 'the start scene'}`);
      // Whatever `quitting` and `transitioning` say: each of them is a way of
      // leaving the project too.
      if (editors.length === 0) onProjectLeft();

      // Back to the picker rather than out of the app: closing the last scene is
      // leaving the project, not leaving the editor. Not during a project switch,
      // which builds its own window once every old one has gone.
      if (leftWithNothing(editors.length, flags())) openLauncher();
    });

    launcher?.close();
    return win;
  }

  /** Whether nothing unsaved holds a window back: it has none, or its person said to discard it. */
  function mayClose(entry: Editor): boolean {
    return entry.allowClose || !needsDiscardPrompt(session.isDirty(entry.contentsId), smokeTest());
  }

  /**
   * Closes a window, and waits until it has gone.
   *
   * `close()` only asks: the prompt is answered before it returns, but the page
   * is then told, in its own process, and the window goes a moment later. Read
   * as gone or kept straight after the call, every window looked kept: Open
   * Project… closed the project and never opened the one that was picked.
   *
   * @returns `false` when it stays: its person said no at the prompt, or a
   *   script of the project holds the page with a `beforeunload` of its own.
   */
  async function closeEditor(entry: Editor): Promise<boolean> {
    entry.win.close();
    if (entry.win.isDestroyed()) return true;
    if (!mayClose(entry)) return false;
    return new Promise((resolve) => {
      entry.win.once('closed', () => resolve(true));
      entry.win.webContents.once('will-prevent-unload', () => resolve(false));
    });
  }

  /** @returns `false` when a window stays; see `closeEditor`. */
  async function closeAllEditors(): Promise<boolean> {
    // One after the other, up to the first that stays. Everything already
    // closed stays closed — the alternative is reopening windows the user has
    // watched disappear. Over a copy, because each close splices the entry out
    // of `editors` from its own handler.
    for (const entry of [...editors]) if (!(await closeEditor(entry))) return false;
    return true;
  }

  function focusScene(from: number, sceneId: SceneId): boolean {
    const plan = planSwitchScene(editors, from, sceneId);
    if (plan.do !== 'focus') return false;
    plan.entry.win.focus();
    return true;
  }

  function switchScene(from: number, sceneId: SceneId): boolean {
    const plan = planSwitchScene(editors, from, sceneId);
    if (plan.do === 'focus') plan.entry.win.focus();
    if (plan.do !== 'switch') return false;
    noteScene(from, sceneId);
    return true;
  }

  async function pickPaths(from: number, options: Electron.OpenDialogOptions): Promise<readonly string[]> {
    const window = windowOf(from);
    const { canceled, filePaths } = await (window
      ? dialog.showOpenDialog(window, options)
      : dialog.showOpenDialog(options));
    return canceled ? [] : filePaths;
  }

  async function pickFolder(from: number, options: Electron.OpenDialogOptions): Promise<string | null> {
    if (smokeTest()) return options.defaultPath ?? null;
    const [picked] = await pickPaths(from, options);
    return picked ?? null;
  }

  async function pickSavePath(from: number, options: Electron.SaveDialogOptions): Promise<string | null> {
    if (smokeTest()) return options.defaultPath ?? null;
    const window = windowOf(from);
    const { canceled, filePath } = await (window
      ? dialog.showSaveDialog(window, options)
      : dialog.showSaveDialog(options));
    return canceled || filePath === '' ? null : filePath;
  }

  async function ask(from: number, options: Electron.MessageBoxOptions): Promise<number> {
    if (smokeTest()) return options.cancelId ?? 0;
    const window = windowOf(from);
    const { response } = await (window
      ? dialog.showMessageBox(window, options)
      : dialog.showMessageBox(options));
    return response;
  }

  return {
    openLauncher,
    openEditor,
    openSceneWindow,
    focusScene,
    switchScene,
    noteScene,
    isSceneOpenElsewhere: (from, sceneId) => isSceneOpenElsewhere(editors, from, sceneId),
    projectOf: (from) => editorFor(from)?.projectPath ?? null,
    editorContents: () => editors.map((entry) => entry.win.webContents),
    isTransitioning: () => transitioning,
    beginQuit: () => {
      quitting = true;
    },
    pickPaths,
    pickFolder,
    pickSavePath,
    ask,
    showItemInFolder: (path) => shell.showItemInFolder(path),
  };
}
