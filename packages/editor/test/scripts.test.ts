import type { ScriptBuildResult } from '@three-studio/host-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScriptsService, type ScriptsService } from '../src/services/scripts';
import { testHost } from './services';

/*
 * What Play imports. The main process compiles on every call, and the window
 * tells a new build from the one it holds by its code alone.
 *
 * An import is counted where the bundle is turned into a URL. The URL handed
 * back is a `data:` module, which Node imports where a `blob:` one cannot be.
 */

let answers: ScriptBuildResult[] = [];
let imports = 0;
let service: ScriptsService;

function build(code: string, overrides: Partial<ScriptBuildResult> = {}): ScriptBuildResult {
  return { code, errors: [], warnings: [], scriptCount: 1, ...overrides };
}

async function run(result: ScriptBuildResult): Promise<boolean> {
  answers.push(result);
  return service.build();
}

beforeEach(() => {
  answers = [];
  imports = 0;
  // A service of its own for each case: what was imported is the service's.
  service = createScriptsService(
    testHost({
      'scripts:build': () => {
        const next = answers.shift();
        if (next === undefined) throw new Error('scripts.build was not expected');
        return next;
      },
    }).bridge,
  );
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    imports += 1;
    return 'data:text/javascript,export%20%7B%7D%3B';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Play’s scripts', () => {
  it('imports the first build, and says the classes changed', async () => {
    expect(await run(build('A'))).toBe(true);

    expect(imports).toBe(1);
    expect(service.store.getState().revision).toBe(1);
    expect(service.store.getState().errors).toEqual([]);
  });

  it('does not import the same code again', async () => {
    await run(build('A'));
    expect(await run(build('A'))).toBe(true);

    expect(imports).toBe(1);
    expect(service.store.getState().revision).toBe(1);
  });

  it('imports code that differs from what it imported', async () => {
    await run(build('A'));
    expect(await run(build('B'))).toBe(true);

    expect(imports).toBe(2);
    expect(service.store.getState().revision).toBe(2);
  });

  it('imports the same code again after a failed build dropped its classes', async () => {
    await run(build('A'));
    expect(await run(build('', { errors: ['Fresh.ts: Expected ";"'] }))).toBe(false);
    expect(await run(build('A'))).toBe(true);

    expect(imports).toBe(2);
    expect(service.store.getState().errors).toEqual([]);
  });
});
