import { fixedId, type SceneId } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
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
} from '../src/main/windowPolicy';

/*
 * The rules that move between windows, run without any.
 *
 * `windows.ts` had no test, and it is all policy: which window a request goes
 * to, when the picker comes back, when unsaved work has to be confirmed away.
 * Every one of those was written inside a `BrowserWindow` callback, so checking
 * one meant launching the application and clicking.
 */

const MAIN = fixedId('scene', 'main');
const BOSS = fixedId('scene', 'Boss');

const editor = (
  contentsId: number,
  sceneId: SceneId | null,
  projectPath = '/Races',
): OpenScene => ({
  projectPath,
  sceneId,
  contentsId,
});

describe('a scene open somewhere else', () => {
  it('is not open elsewhere when nothing shows it', () => {
    expect(isSceneOpenElsewhere([editor(1, MAIN)], 1, BOSS)).toBe(false);
  });

  it('is not open elsewhere when the window asking is the one showing it', () => {
    // Deleting the scene you are editing is your own business; the refusal is
    // about taking a file out from under somebody else.
    expect(isSceneOpenElsewhere([editor(1, BOSS)], 1, BOSS)).toBe(false);
  });

  it('is open elsewhere when another window shows it', () => {
    const editors = [editor(1, MAIN), editor(2, BOSS)];
    expect(isSceneOpenElsewhere(editors, 1, BOSS)).toBe(true);
  });
});

describe('opening a project', () => {
  it('builds a window when nothing is open', () => {
    expect(planOpenEditor([], '/Races')).toEqual({ do: 'build' });
  });

  it('focuses what is open when the project is already the open one', () => {
    const editors = [editor(1, MAIN)];
    expect(planOpenEditor(editors, '/Races')).toEqual({ do: 'focus', entry: editors[0] });
  });

  it('focuses the window that already shows the scene', () => {
    // Never a second window onto the same scene: two documents over one file
    // means whichever saves last silently wins.
    const editors = [editor(1, MAIN), editor(2, BOSS)];
    expect(planOpenEditor(editors, '/Races', BOSS)).toEqual({ do: 'focus', entry: editors[1] });
  });

  it('builds one for a scene of the same project that nothing shows', () => {
    expect(planOpenEditor([editor(1, MAIN)], '/Races', BOSS)).toEqual({ do: 'build' });
  });

  it('replaces every window when the project is a different one', () => {
    // All editor windows share one project: the main process serves the asset
    // protocol from a single root, so a second project would be a second
    // process.
    expect(planOpenEditor([editor(1, MAIN)], '/Platformer')).toEqual({ do: 'replace' });
  });

  it('does not count a window that has not said which scene it is on', () => {
    // The race this leaves open, written down rather than pretended away: a
    // window is built before its renderer reports a scene, so asking for that
    // scene in the moment between builds a second window onto it.
    expect(planOpenEditor([editor(1, null)], '/Races', BOSS)).toEqual({ do: 'build' });
  });
});

describe('opening a scene in a window of its own', () => {
  it('does nothing when no project is open', () => {
    // Reached from inside an editor, so with none there is no project to name.
    expect(planSceneWindow([], BOSS)).toEqual({ do: 'nothing' });
  });

  it('focuses the window that has it', () => {
    const editors = [editor(1, MAIN), editor(2, BOSS)];
    expect(planSceneWindow(editors, BOSS)).toEqual({ do: 'focus', entry: editors[1] });
  });

  it('builds one on the open project', () => {
    expect(planSceneWindow([editor(1, MAIN)], BOSS)).toEqual({
      do: 'build',
      projectPath: '/Races',
    });
  });
});

describe('pointing a window at another scene', () => {
  it('does nothing for a window the list does not know', () => {
    // A message from a renderer whose window has already gone.
    expect(planSwitchScene([editor(1, MAIN)], 99, BOSS)).toEqual({ do: 'nothing' });
  });

  it('brings forward the window that already has the scene', () => {
    const editors = [editor(1, MAIN), editor(2, BOSS)];
    expect(planSwitchScene(editors, 1, BOSS)).toEqual({ do: 'focus', entry: editors[1] });
  });

  it('never focuses the window asking', () => {
    // Its own scene is not "shown elsewhere": the window does nothing for it
    // before asking, and the claim leaves it where it is.
    const editors = [editor(1, BOSS)];
    expect(planSwitchScene(editors, 1, BOSS)).toEqual({ do: 'switch', entry: editors[0] });
  });

  it('notes the asking window on a scene nothing shows, with no reload', () => {
    const editors = [editor(1, MAIN)];
    expect(planSwitchScene(editors, 1, BOSS)).toEqual({ do: 'switch', entry: editors[0] });
  });
});

describe('being left with nothing', () => {
  const calm = { quitting: false, transitioning: false };

  it('is true once the last editor has gone', () => {
    // Closing the last scene is leaving the project, not leaving the editor.
    expect(leftWithNothing(0, calm)).toBe(true);
  });

  it('is false while an editor is still open', () => {
    expect(leftWithNothing(1, calm)).toBe(false);
  });

  it('is false during a quit', () => {
    // Otherwise a deliberate exit opens a window a few milliseconds before the
    // process dies — harmless when it really does die, and a window left on
    // screen when it does not.
    expect(leftWithNothing(0, { ...calm, quitting: true })).toBe(false);
  });

  it('is false in the middle of a project switch', () => {
    // A switch has a moment with no window at all, because a close may still be
    // cancelled and so has to finish before the replacement is built.
    expect(leftWithNothing(0, { ...calm, transitioning: true })).toBe(false);
  });
});

describe('a window opened beside another', () => {
  const minimum = { width: 1100, height: 680 };
  // A 14-inch MacBook's screen, below the menu bar.
  const laptop = { x: 0, y: 33, width: 1512, height: 949 };

  it('lands one step down and to the right, at the same size, where the screen has room', () => {
    const area = { x: 0, y: 25, width: 2560, height: 1415 };

    expect(placeBeside({ x: 480, y: 220, width: 1600, height: 1000 }, area, minimum)).toEqual({
      x: 512,
      y: 252,
      width: 1600,
      height: 1000,
    });
  });

  it('is no larger than what is left of a screen the first one fills', () => {
    // Asked for at the same size, the system put it back exactly over the first.
    expect(placeBeside(laptop, laptop, minimum)).toEqual({ x: 32, y: 65, width: 1480, height: 917 });
  });

  it('starts again at the corner once a step would leave less than the minimum', () => {
    const late = { x: 400, y: 280, width: 1112, height: 702 };

    expect(placeBeside(late, laptop, minimum)).toEqual({ x: 0, y: 33, width: 1112, height: 702 });
  });

  it('goes by the screen it is on, wherever that one is', () => {
    const left = { x: -1920, y: 0, width: 1920, height: 1055 };

    expect(placeBeside({ x: -1920, y: 0, width: 1600, height: 1000 }, left, minimum)).toEqual({
      x: -1888,
      y: 32,
      width: 1600,
      height: 1000,
    });
  });
});

describe('confirming unsaved work away', () => {
  it('asks when there is work to lose', () => {
    expect(needsDiscardPrompt(true, false)).toBe(true);
  });

  it('does not ask when there is not', () => {
    expect(needsDiscardPrompt(false, false)).toBe(false);
  });

  it('does not ask the smoke harness, which cannot answer', () => {
    expect(needsDiscardPrompt(true, true)).toBe(false);
  });
});

describe('a link handed to the system', () => {
  it.each(['http://localhost:7700/x/', 'HTTPS://example.com'])('opens %s in the browser', (url) => {
    expect(opensInBrowser(url)).toBe(true);
  });

  it.each([
    'file:///Applications/Calculator.app',
    'smb://host/share',
    'javascript:alert(1)',
    'studio-asset://x',
    'mailto:a@b.c',
    'not a url',
  ])('never hands over %s', (url) => {
    // The system gives a link to whatever claims its scheme — a `file:` link
    // to a `.command` file runs in Terminal — and a project's own script can
    // ask for one with `window.open`.
    expect(opensInBrowser(url)).toBe(false);
  });
});

describe("a window's title bar", () => {
  it('is drawn by the editor on macOS, around lights whose box the page can read', () => {
    // The overlay is what puts the lights' box into `env(titlebar-area-*)`: the
    // page sizes its title bar from it, which is how the title stays level with
    // the lights whatever the page zoom.
    expect(windowChrome('darwin', 'editor')).toEqual({
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 10 },
      titleBarOverlay: true,
    });
  });

  it('leaves the launcher as it was', () => {
    expect(windowChrome('darwin', 'launcher')).toEqual({
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 13 },
    });
  });

  it.each(['win32', 'linux'] as const)('keeps the frame the system draws on %s', (platform) => {
    // The frame shows the title the editor sets, and drags the window itself.
    expect(windowChrome(platform, 'editor')).toEqual({ titleBarStyle: 'default' });
    expect(windowChrome(platform, 'launcher')).toEqual({ titleBarStyle: 'default' });
  });
});
