import { join } from 'node:path';
import { BrowserWindow, app, dialog, screen, shell } from 'electron';
import type { SceneId } from '@three-studio/core';
import type { WindowRole } from '@three-studio/host-api';
import { forgetWindow, isDirty } from './session';
import {
  isSceneOpenElsewhere as sceneIsOpenElsewhere,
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

/** What has to happen once the project's last editor window has gone; see `onProjectLeft`. */
const projectLeftListeners: (() => void)[] = [];

/**
 * Registers what has to happen when the project's last editor window closes.
 *
 * That is what "the project closes" means, whatever the reason: Close Project,
 * which is `window.close()`; another project replacing it, which closes every
 * window first; the app quitting. No renderer sends `project:close`, so this
 * is the one place all three pass through.
 */
export function onProjectLeft(listener: () => void): void {
  projectLeftListeners.push(listener);
}

/**
 * Says the application is leaving on purpose.
 *
 * `app.exit()` skips `before-quit`, so a deliberate exit still ran the close
 * handlers with `quitting` false — and every headless check ended by opening a
 * launcher window a few milliseconds before the process died. Harmless when the
 * process really does die, and a window left behind on a screen when it does
 * not.
 */
export function beginQuit(): void {
  quitting = true;
}

/** Whether the app is between projects; see `transitioning`. */
export function isTransitioning(): boolean {
  return transitioning;
}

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

function editorFor(contents: Electron.WebContents): Editor | undefined {
  return editors.find((entry) => entry.contentsId === contents.id);
}

/** The two exclusions every "is anything left" question has to allow for. */
function flags(): { quitting: boolean; transitioning: boolean } {
  return { quitting, transitioning };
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

/** See `windowPolicy`. Exported here because the IPC layer asks the windows. */
export function isSceneOpenElsewhere(from: Electron.WebContents, sceneId: SceneId): boolean {
  return sceneIsOpenElsewhere(editors, from.id, sceneId);
}

/** Every editor window, for telling them all that the project has changed. */
export function editorWindows(): readonly BrowserWindow[] {
  return editors.map((entry) => entry.win);
}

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
 *
 * Traced only when the scene changes, so a window reopening on its own scene
 * adds nothing to the log, and one opened on the start scene says which.
 */
export function noteScene(contents: Electron.WebContents, sceneId: SceneId): void {
  const entry = editorFor(contents);
  if (!entry || entry.sceneId === sceneId) return;
  trace(`editor now on ${sceneId}, was ${entry.sceneId ?? 'the start scene'}`);
  entry.sceneId = sceneId;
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

export function openLauncher(): BrowserWindow {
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

/**
 * Opens a project, on one scene, in one window.
 *
 * Three cases, and they are what makes a set of windows behave like a set
 * rather than a pile: the scene is already open somewhere, so focus it; another
 * project is open, so take its windows down first; or there is a window to
 * build.
 */
export function openEditor(projectPath: string, sceneId?: SceneId): BrowserWindow | null {
  const plan = planOpenEditor(editors, projectPath, sceneId);
  if (plan.do === 'focus') {
    plan.entry.win.focus();
    return plan.entry.win;
  }
  // Another project. Every window has to go, and any of them may still say no
  // at its unsaved-changes prompt — so nothing is built until they have all
  // actually gone.
  if (plan.do === 'replace' && !closeAllEditors()) return null;

  return createEditor(projectPath, sceneId);
}

/**
 * Opens a scene of the project already open, in a window of its own.
 *
 * What "Open in New Window" reaches. Focuses the window that has it rather than
 * building a second one onto the same file.
 */
export function openSceneWindow(sceneId: SceneId): BrowserWindow | null {
  const plan = planSceneWindow(editors, sceneId);
  if (plan.do === 'nothing') return null;
  if (plan.do === 'focus') {
    plan.entry.win.focus();
    return plan.entry.win;
  }
  return createEditor(plan.projectPath, sceneId);
}

/** The smallest an editor window may be; see `placeBeside`, which keeps to it too. */
const EDITOR_MINIMUM = { width: 1100, height: 680 };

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

  win.on('close', (event) => {
    if (entry.allowClose || !needsDiscardPrompt(isDirty(entry.contentsId), smokeTest())) return;
    event.preventDefault();

    if (confirmDiscard(win, 'Closing now discards them.')) {
      entry.allowClose = true;
      win.close();
    }
  });

  win.on('closed', () => {
    const index = editors.indexOf(entry);
    if (index >= 0) editors.splice(index, 1);
    forgetWindow(entry.contentsId);
    trace(`editor closed on ${entry.sceneId ?? 'the start scene'}`);
    // Whatever `quitting` and `transitioning` say: each of them is a way of
    // leaving the project too.
    if (editors.length === 0) for (const listener of projectLeftListeners) listener();

    // Back to the picker rather than out of the app: closing the last scene is
    // leaving the project, not leaving the editor. Not during a project switch,
    // which builds its own window once every old one has gone.
    if (leftWithNothing(editors.length, flags())) openLauncher();
  });

  launcher?.close();
  return win;
}

/** @returns `false` when a window said no at its unsaved-changes prompt. */
function closeAllEditors(): boolean {
  transitioning = true;
  try {
    // `every` stops at the first window that is still here, which means it was
    // cancelled. Everything already closed stays closed — the alternative is
    // reopening windows the user has watched disappear. Over a copy, because
    // each close splices the entry out of `editors` from its own handler.
    return [...editors].every((entry) => {
      entry.win.close();
      return entry.win.isDestroyed();
    });
  } finally {
    transitioning = false;
  }
}

/**
 * Brings forward the window that shows a scene, other than the one asking.
 *
 * What a window asks before it switches: a scene shown elsewhere is a focus and
 * nothing else, so the asking window does not first save its prefabs or ask
 * about its unsaved work for a scene it will not show.
 *
 * @returns `true` when another window shows the scene, now in front.
 */
export function focusScene(from: Electron.WebContents, sceneId: SceneId): boolean {
  const plan = planSwitchScene(editors, from.id, sceneId);
  if (plan.do !== 'focus') return false;
  plan.entry.win.focus();
  return true;
}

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
 * @param from The window asking. With several open, "the editor" is not a
 *   thing — the one that asked is the one that moves.
 * @returns `false` when another window shows the scene: that one comes forward.
 */
export function switchScene(from: Electron.WebContents, sceneId: SceneId): boolean {
  const plan = planSwitchScene(editors, from.id, sceneId);
  if (plan.do === 'focus') plan.entry.win.focus();
  if (plan.do !== 'switch') return false;
  noteScene(from, sceneId);
  return true;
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
