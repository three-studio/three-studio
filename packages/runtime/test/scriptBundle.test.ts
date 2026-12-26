import { fixedId } from '@three-studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Behaviour } from '../src/scripting/ScriptApi';
import { scriptClassesOf } from '../src/scripting/scriptBundle';
import { loadScriptBundle } from '../src/scripting/scriptLoader';
import { loadedInPage, scriptPage } from './scriptPage';

/*
 * A compiled bundle leaves its classes on the page, and is a build of the
 * author's code: nothing checks what it holds before the host reads it, so the
 * host decodes it.
 */

const DOOR = fixedId('asset', 'script-door');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a bundle's classes", () => {
  it('keeps each pair of an asset id and a Behaviour subclass', () => {
    class Door extends Behaviour {}

    expect([...scriptClassesOf({ scripts: [[DOOR, Door]] })]).toEqual([[DOOR, Door]]);
  });

  it('drops a function that is no Behaviour, an id that is none, and what is no pair', () => {
    class Door extends Behaviour {}
    // A helper's default export: a function, and no script. Taken for one, it
    // failed at its first hook.
    function lerp(): number {
      return 0;
    }

    const classes = scriptClassesOf({
      scripts: [[DOOR, lerp], ['', Door], ['script-gate', undefined], 'script-wall', ['script-arch', Door]],
    });

    expect([...classes.keys()]).toEqual(['script-arch']);
  });

  it('holds nothing for a bundle that has no scripts', () => {
    for (const bundle of [{}, { scripts: 'none' }, null, 'none']) {
      expect(scriptClassesOf(bundle).size).toBe(0);
    }
  });
});

describe('a bundle that does not load', () => {
  it('is said by its address when there is nothing there', async () => {
    const page = scriptPage();
    vi.stubGlobal('document', page.document);

    await expect(loadScriptBundle('https://games.example/game/scripts.js')).rejects.toThrow(
      'https://games.example/game/scripts.js could not be loaded.',
    );
    expect(page.tags.size).toBe(0);
  });

  it('is said too when what is there is no script the page can run, the page saying why', async () => {
    const page = scriptPage();

    // What a build of an earlier version holds: a module.
    await expect(loadedInPage('export const scripts = [];', page)).rejects.toThrow(/^blob:.* did not run/);
    expect(page.uncaught.map(String)).toEqual([expect.stringContaining("SyntaxError: Unexpected token 'export'")]);
    expect(page.tags.size).toBe(0);
  });
});
