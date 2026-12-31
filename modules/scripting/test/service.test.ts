import {
  createEmptyScene,
  createEntity,
  defaultSettings,
  fixedId,
  serializeScene,
  type AssetEntry,
  type AssetId,
} from '@three-studio/core';
import type { StudioBridge } from '@three-studio/host-api';
import { createMeshComponent } from '@three-studio/render3d/core';
import { scriptType } from '@three-studio/scripting/core';
import type { ScriptBuildResult } from '@three-studio/scripting/host-api';
import { ScriptBundle, scriptTypings } from '@three-studio/scripting/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { inspectorSignature } from '../../../packages/editor/src/inspector/buildInspector';
import { assetsHost, opened, testHost, testServices } from '../../../packages/editor/test/services';
import { newScript } from '../src/editor/commands';
import { scriptsService, type ScriptsService } from '../src/editor/service';
import { scriptPage } from './scriptPage';
import { windowRegistries } from './windowRegistries';

/*
 * What Play runs. The main process compiles on every call, and the window tells
 * a new build from the one it holds by its code alone.
 */

const registries = windowRegistries();

/** A build whose bundle a page runs, told from another's by `name`. */
function build(name: string, overrides: Partial<ScriptBuildResult> = {}): ScriptBuildResult {
  const code = `globalThis.__STUDIO_SCRIPT_API__.bundle = Promise.resolve({ name: '${name}' });`;
  return { code, errors: [], warnings: [], ...overrides };
}

/** The scripts' service of a window on this host. */
const serviceOn = (host: StudioBridge): ScriptsService => scriptsService.of(testServices({ registries, host }));

/** A service of its own for each case, what was loaded being the service's, and a build of it that the host answers so. */
function compiling() {
  const answers: ScriptBuildResult[] = [];
  const service = serviceOn(
    testHost({
      'contributed:scripting.build': () => {
        const next = answers.shift();
        if (next === undefined) throw new Error('scripting.build was not expected');
        return next;
      },
    }).bridge,
  );
  const run = (result: ScriptBuildResult): Promise<boolean> => {
    answers.push(result);
    return service.build();
  };
  return { service, answers, run };
}

/** How many bundles were loaded: each is turned into a URL first. */
const loads = (): number => vi.mocked(URL.createObjectURL).mock.calls.length;

beforeEach(() => {
  vi.stubGlobal('document', scriptPage().document);
  vi.spyOn(URL, 'createObjectURL');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Play’s scripts', () => {
  it('loads the first build, and says the classes changed', async () => {
    const { service, run } = compiling();
    expect(await run(build('A'))).toBe(true);

    expect(loads()).toBe(1);
    expect(service.store.getState().revision).toBe(1);
    expect(service.store.getState().errors).toEqual([]);
  });

  it('does not load the same code again', async () => {
    const { service, run } = compiling();
    await run(build('A'));
    expect(await run(build('A'))).toBe(true);

    expect(loads()).toBe(1);
    expect(service.store.getState().revision).toBe(1);
  });

  it('loads code that differs from what it loaded', async () => {
    const { service, run } = compiling();
    await run(build('A'));
    expect(await run(build('B'))).toBe(true);

    expect(loads()).toBe(2);
    expect(service.store.getState().revision).toBe(2);
  });

  it('loads the same code again after a failed build dropped its classes', async () => {
    const { service, run } = compiling();
    await run(build('A'));
    expect(await run(build('', { errors: ['Fresh.ts: Expected ";"'] }))).toBe(false);
    expect(await run(build('A'))).toBe(true);

    expect(loads()).toBe(2);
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
    const service = serviceOn(
      testHost({
        'contributed:scripting.build': () => {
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
    expect(loads()).toBe(2);
  });
});

/*
 * Play runs what is on screen: it asks for a compile afresh, and one refused
 * keeps the game from starting rather than run the scripts as they were.
 */
describe('Play, before there is a game', () => {
  it('is given the classes just compiled, or how many errors there are', async () => {
    const { service, answers } = compiling();
    answers.push(build('A'));
    const given = await service.beforePlay();
    expect(given).toEqual({ ok: true, kind: 'script', bundle: service.store.getState().bundle });
    expect(service.store.getState().bundle).toBeInstanceOf(ScriptBundle);

    const refusal = { ok: false, title: 'Scripts did not compile' };
    answers.push(build('', { errors: ['Player.ts(3,1): error TS1005'] }));
    expect(await service.beforePlay()).toEqual({ ...refusal, description: '1 error, listed in the Console.' });
    answers.push(build('', { errors: ['Player.ts(3,1): error TS1005', 'Enemy.ts(9,4): error TS2304'] }));
    expect(await service.beforePlay()).toEqual({ ...refusal, description: '2 errors, listed in the Console.' });
    expect(service.store.getState().bundle).toBeNull();
  });
});

/*
 * What the window does with the scripts by itself: their typings, for an editor
 * of the author's own, written from the registries this window runs — the main
 * process activates no runtime part, and cannot know what a module gives
 * scripts —, and a compile as they change, since the Inspector shows the fields
 * each declares today.
 */
describe('a project open in the window', () => {
  const SPIN = fixedId('asset', 'Spin');
  const TURN = fixedId('asset', 'Turn');

  function script(id: AssetId, modifiedAt = 1, path = `assets/scripts/${id}.ts`): AssetEntry {
    return {
      id,
      name: id,
      kind: 'script',
      path,
      folder: 'scripts',
      sizeBytes: 1,
      modifiedAt,
      importedAt: 1,
      hash: `${modifiedAt}`,
      settings: { kind: 'script' },
      importedPath: null,
    };
  }

  const brick: AssetEntry = {
    ...script(fixedId('asset', 'brick')),
    kind: 'material',
    path: 'assets/brick.material.json',
    settings: defaultSettings(registries, 'material'),
  };

  /** A window open on a project that holds these, and each compile it asked for. */
  async function windowOn(...assets: readonly AssetEntry[]) {
    const host = assetsHost(
      () => ({ assets }),
      () => ({ 'contributed:scripting.writeTypings': undefined }),
    );
    const services = testServices({ registries, host: host.bridge });
    const compiled = vi.spyOn(scriptsService.of(services), 'build').mockResolvedValue(true);
    services.project.adopt(opened(serializeScene(registries, createEmptyScene())));
    await services.assets.reached(1);
    return { services, host, compiled };
  }

  it('has its scripts compiled when one is there, comes, changes, moves or goes, and for nothing else', async () => {
    const { host, compiled } = await windowOn(script(SPIN), brick);
    expect(compiled).toHaveBeenCalledTimes(1);
    const compiledAfter = (change: Parameters<typeof host.tell>[0]): number => {
      compiled.mockClear();
      host.tell(change);
      return compiled.mock.calls.length;
    };

    expect(compiledAfter({ entries: [{ ...brick, modifiedAt: 2 }] })).toBe(0);
    expect(compiledAfter({ folders: ['scripts'] })).toBe(0);
    expect(compiledAfter({ entries: [script(TURN), { ...brick, modifiedAt: 3 }] })).toBe(1);
    expect(compiledAfter({ entries: [script(TURN, 2)] })).toBe(1);
    expect(compiledAfter({ entries: [script(TURN, 2, 'assets/Turn.ts')] })).toBe(1);
    expect(compiledAfter({ removed: [TURN] })).toBe(1);
    expect(compiledAfter({ removed: [brick.id] })).toBe(0);
  });

  it('has nothing compiled when it holds no script', async () => {
    const { compiled } = await windowOn(brick);

    expect(compiled).not.toHaveBeenCalled();
  });

  it('has the typings of the registries this window runs written once, as it opens', async () => {
    const { services, host } = await windowOn(script(SPIN));
    const { project, scenes } = services.project.store.getState();
    if (project === null) throw new Error('the project is not open');

    // What a window told of its project's files hears again and again.
    services.project.adoptContents({ project: { ...project, name: 'Renamed' }, scenes: [...scenes], refusedScenes: [] });

    expect(host.invoked.filter(([name]) => name === 'contributed:scripting.writeTypings')).toEqual([
      ['contributed:scripting.writeTypings', [scriptTypings(registries)]],
    ]);
  });
});

describe('New Script', () => {
  it('makes one in the folder the Project panel has open, and leaves it to the scripts’ own at the top', async () => {
    const host = assetsHost(
      () => ({ folders: ['props'] }),
      () => ({ 'contributed:scripting.create': 'assets/props/Spinner.ts' }),
    );
    const services = testServices({ registries, host: host.bridge });
    await services.assets.refresh();

    for (const folder of ['props', '']) {
      services.assets.setFolder(folder);
      newScript.run(currentContext(registries, services));
      services.dialogs.submit('Spinner');
      await vi.waitFor(() => expect(host.invoked.at(-1)).toEqual(['contributed:scripting.create', ['Spinner', folder]]));
    }
  });
});

describe('the Inspector, once the scripts are compiled again', () => {
  it('shows a scripted entity’s fields anew, and leaves the pane of one without a script', async () => {
    const services = testServices({ registries, host: testHost({ 'contributed:scripting.build': build('A') }).bridge });
    const crate = createEntity('Crate', [createMeshComponent('box')]);
    const door = createEntity('Door', [{ ...scriptType.create(), assetId: fixedId('asset', 'Door') }]);
    services.documents.load(sceneWith([crate, door]));
    const panes = () => [crate, door].map(({ entity }) => inspectorSignature(registries, services, entity.id));
    const [crateBefore, doorBefore] = panes();

    await scriptsService.of(services).build();

    const [crateAfter, doorAfter] = panes();
    expect(crateAfter).toBe(crateBefore);
    expect(doorAfter).not.toBe(doorBefore);
  });
});
