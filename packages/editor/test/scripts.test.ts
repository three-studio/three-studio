import type { ScriptBuildResult } from '@three-studio/host-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScriptsService, type ScriptsService } from '../src/services/scripts';
import { scriptPage } from '../../runtime/test/scriptPage';
import { testHost } from './services';

/*
 * What Play runs. The main process compiles on every call, and the window tells
 * a new build from the one it holds by its code alone.
 *
 * A load is counted where the bundle is turned into a URL.
 */

let answers: ScriptBuildResult[] = [];
let loads = 0;
let service: ScriptsService;

/** A build whose bundle a page runs, told from another's by `name`. */
function build(name: string, overrides: Partial<ScriptBuildResult> = {}): ScriptBuildResult {
  const code = `globalThis.__STUDIO_SCRIPT_API__.bundle = Promise.resolve({ name: '${name}' });`;
  return { code, errors: [], warnings: [], scriptCount: 1, ...overrides };
}

async function run(result: ScriptBuildResult): Promise<boolean> {
  answers.push(result);
  return service.build();
}

beforeEach(() => {
  answers = [];
  loads = 0;
  // A service of its own for each case: what was loaded is the service's.
  service = createScriptsService(
    testHost({
      'contributed:scripts.build': () => {
        const next = answers.shift();
        if (next === undefined) throw new Error('scripts.build was not expected');
        return next;
      },
    }).bridge,
  );
  vi.stubGlobal('document', scriptPage().document);
  const createObjectURL = URL.createObjectURL.bind(URL);
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    loads += 1;
    return createObjectURL(blob);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Play’s scripts', () => {
  it('loads the first build, and says the classes changed', async () => {
    expect(await run(build('A'))).toBe(true);

    expect(loads).toBe(1);
    expect(service.store.getState().revision).toBe(1);
    expect(service.store.getState().errors).toEqual([]);
  });

  it('does not load the same code again', async () => {
    await run(build('A'));
    expect(await run(build('A'))).toBe(true);

    expect(loads).toBe(1);
    expect(service.store.getState().revision).toBe(1);
  });

  it('loads code that differs from what it loaded', async () => {
    await run(build('A'));
    expect(await run(build('B'))).toBe(true);

    expect(loads).toBe(2);
    expect(service.store.getState().revision).toBe(2);
  });

  it('loads the same code again after a failed build dropped its classes', async () => {
    await run(build('A'));
    expect(await run(build('', { errors: ['Fresh.ts: Expected ";"'] }))).toBe(false);
    expect(await run(build('A'))).toBe(true);

    expect(loads).toBe(2);
    expect(service.store.getState().errors).toEqual([]);
  });

  /*
   * A script saved in another program, then Play pressed: the window regaining
   * focus builds, and so does Play. Run together, the first could drop the
   * classes the second had just loaded, and the game start with none.
   */
  it('builds one at a time, so that what a build leaves is there when it answers', async () => {
    const asked: string[] = [];
    const finish: ((result: ScriptBuildResult) => void)[] = [];
    service = createScriptsService(
      testHost({
        'contributed:scripts.build': () => {
          asked.push('build');
          return new Promise<ScriptBuildResult>((resolve) => finish.push(resolve));
        },
      }).bridge,
    );
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

    const [focus, play] = [service.build(), service.build()];
    await settled();
    expect(asked).toHaveLength(1);

    finish[0]?.(build('A'));
    expect(await focus).toBe(true);
    await settled();
    expect(asked).toHaveLength(2);
    finish[1]?.(build('B'));
    expect(await play).toBe(true);
    expect(loads).toBe(2);
  });
});
