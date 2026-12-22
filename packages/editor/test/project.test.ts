import {
  PROJECT_FORMAT_VERSION,
  createEmptyScene,
  defaultSettings,
  fixedId,
  serializeScene,
  type AssetEntry,
  type AssetId,
  type OpenProject,
  type ProjectContents,
  type RefusedFile,
} from '@three-studio/core';
import { scriptTypings } from '@three-studio/runtime';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { builtInRegistries } from './registries';
import { assetsHost, testHost, testServices, type HeldAssets } from './services';

const registries = builtInRegistries();

/*
 * A project the window opens is the window's from then on: the scripts' typings
 * are written into it from the registries the window runs, the only place that
 * knows what a module gives scripts, since the main process activates no
 * runtime part.
 */

/** A project opened on `sceneJson`, as the main process answers. */
function opened(sceneJson: string): OpenProject {
  const sceneId = fixedId('scene', 'main');
  return {
    summary: { name: 'Typed', path: '/projects/typed', lastOpenedAt: 1 },
    project: {
      version: PROJECT_FORMAT_VERSION,
      name: 'Typed',
      engineVersion: '0.6.0',
      startScene: sceneId,
      settings: {},
    },
    scenes: [{ id: sceneId, name: 'main', path: 'scenes/main.scene.json', shadowedBy: null }],
    refusedScenes: [],
    sceneId,
    scenePath: 'scenes/main.scene.json',
    sceneJson,
  };
}

/** What the window asks of the main process as it opens a project, none of it settling but the typings' write. */
function host() {
  const pending = () => new Promise<never>(() => {});
  return testHost({
    'assets:list': pending,
    'contributed:scripts.writeTypings': undefined,
  });
}

describe('a project opened in the window', () => {
  it('has the main process write the script typings of the registries the window runs, once', () => {
    const window = host();
    const { project } = testServices({ registries, host: window.bridge });

    project.adopt(opened(serializeScene(registries, createEmptyScene())));

    const typings = window.invoked.filter(([name]) => name === 'contributed:scripts.writeTypings');
    expect(typings).toEqual([['contributed:scripts.writeTypings', [scriptTypings(registries)]]]);
  });

  it('asks for the project the window was opened for, on its scene, and names no folder', async () => {
    const window = testHost({ 'project:open': () => new Promise<never>(() => {}) }, { projectPath: '/projects/typed', sceneId: fixedId('scene', 'boss') });
    const { project } = testServices({ registries, host: window.bridge });

    void project.open();

    expect(window.invoked).toEqual([['project:open', ['boss']]]);
  });

  it('says why when it cannot open', async () => {
    const { project } = testServices({
      registries,
      host: testHost({ 'project:open': () => Promise.reject(new Error('the project moved')) }, { projectPath: '/projects/typed' }).bridge,
    });

    await project.open();

    expect(project.store.getState().error).toContain('the project moved');
    expect(project.store.getState().project).toBeNull();
  });
});

/*
 * What the disk holds that the window did not know, told by a delta, by another
 * window's write, or by the look taken as a window regains focus — each event as
 * likely to say nothing new as something.
 */
describe('a project changed under the window', () => {
  const MAIN = fixedId('scene', 'main');
  const SPIN = fixedId('asset', 'Spin');
  const TURN = fixedId('asset', 'Turn');
  const base = opened(serializeScene(registries, { ...createEmptyScene(), id: MAIN }));
  const { project: file, scenes, refusedScenes } = base;
  const contents: ProjectContents = { project: file, scenes, refusedScenes };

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

  const brick: AssetEntry = { ...script(fixedId('asset', 'brick')), kind: 'material', path: 'assets/brick.material.json', settings: defaultSettings(registries, 'material') };

  /** A refused file, as the scan names it. */
  const refusal = (path: string, message = 'is not JSON'): RefusedFile => ({
    path,
    diagnostics: [{ code: 'field.invalid', message, path: [] }],
  });

  async function windowOn(held: HeldAssets = {}, open: OpenProject = base) {
    const host = assetsHost(
      () => held,
      () => ({ 'contributed:scripts.writeTypings': undefined, 'project:saveScene': undefined }),
    );
    const services = testServices({ registries, host: host.bridge });
    const build = vi.spyOn(services.scripts, 'build').mockResolvedValue(true);
    const warned: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((line) => void warned.push(String(line)));
    onTestFinished(() => warn.mockRestore());
    services.project.adopt(open);
    await vi.waitFor(() => expect(services.assets.store.getState().loading).toBe(false));
    await services.assets.reached(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return {
      ...services,
      host,
      build,
      /** The files said to be unreadable, by path, each time it was said. */
      named: () => warned.map((line) => line.split(/[:\n]/)[0]),
      toasts: () => services.notifications.store.getState().toasts.map((toast) => toast.title),
    };
  }

  it('is followed only where it differs: the same contents replace nothing', async () => {
    const { project, settings } = await windowOn();
    const before = project.store.getState();
    const applied = settings.store.getState();

    project.adoptContents(structuredClone(contents));
    expect(project.store.getState()).toBe(before);
    expect(settings.store.getState()).toBe(applied);

    project.adoptContents({ ...contents, project: { ...file, name: 'Renamed' } });
    expect(project.store.getState().project?.name).toBe('Renamed');
  });

  // Saved under the name it had, a scene renamed in the Finder is two files with
  // one id, and the one on screen is shadowed or shadows at the next opening.
  it('has its scene saved where it now is, renamed outside', async () => {
    const { project, host } = await windowOn();

    project.adoptContents({ ...contents, scenes: [{ id: MAIN, name: 'Lobby', path: 'scenes/Lobby.scene.json', shadowedBy: null }] });
    await project.save();

    expect(host.invoked.filter(([name]) => name === 'project:saveScene').map(([, args]) => args[0])).toEqual(['scenes/Lobby.scene.json']);
  });

  it('goes on saving its scene to its own file when a copy of it comes first in the list', async () => {
    const { project } = await windowOn();
    const copy = { id: MAIN, name: 'Copy', path: 'scenes/Copy.scene.json', shadowedBy: null };

    project.adoptContents({ ...contents, scenes: [copy, ...scenes.map((scene) => ({ ...scene, shadowedBy: copy.path }))] });

    expect(project.store.getState().scenePath).toBe('scenes/main.scene.json');
  });

  it('keeps the path of a scene whose file is gone, for its next save to bring it back', async () => {
    const { project } = await windowOn();

    project.adoptContents({ ...contents, scenes: [] });

    expect(project.store.getState()).toMatchObject({ sceneId: MAIN, scenePath: 'scenes/main.scene.json' });
  });

  it('names a file it cannot read when it comes, once, wherever it comes from', async () => {
    const old = refusal('assets/old.png.meta.json');
    const { project, host, named, toasts } = await windowOn(
      { assets: [brick], refused: [old], documents: { material: { brick: '{"version":99}' } } },
      { ...base, refusedScenes: [refusal('scenes/Old.scene.json')] },
    );
    expect(named()).toEqual(['scenes/Old.scene.json', 'assets/old.png.meta.json', 'assets/brick.material.json']);
    expect(toasts()).toEqual(['3 files could not be read']);

    // Nothing new in what each says again.
    host.tell({ refused: [old] });
    project.adoptContents({ ...contents, refusedScenes: [refusal('scenes/Old.scene.json')] });
    host.tell({ entries: [{ ...brick, path: 'assets/other.png' }] });
    expect(named()).toHaveLength(3);

    host.tell({ refused: [old, refusal('assets/copy.png.meta.json')] });
    project.adoptContents({ ...contents, refusedScenes: [refusal('scenes/Old.scene.json'), refusal('scenes/New.scene.json')] });
    expect(named().slice(3)).toEqual(['assets/copy.png.meta.json', 'scenes/New.scene.json']);

    // Put right, then broken again; and broken another way.
    host.tell({ refused: [old] });
    host.tell({ refused: [old, refusal('assets/copy.png.meta.json')] });
    host.tell({ refused: [old, refusal('assets/copy.png.meta.json', 'is another file')] });
    expect(named().slice(5)).toEqual(['assets/copy.png.meta.json', 'assets/copy.png.meta.json']);
  });

  it('has its scripts built when one is there, comes, changes, moves or goes, and for nothing else', async () => {
    const { host, build } = await windowOn({ assets: [script(SPIN), brick] });
    expect(build).toHaveBeenCalledTimes(1);
    const built = (change: Parameters<typeof host.tell>[0]): number => {
      build.mockClear();
      host.tell(change);
      return build.mock.calls.length;
    };

    expect(built({ entries: [{ ...brick, modifiedAt: 2 }] })).toBe(0);
    expect(built({ folders: ['scripts'] })).toBe(0);
    expect(built({ entries: [script(TURN), { ...brick, modifiedAt: 3 }] })).toBe(1);
    expect(built({ entries: [script(TURN, 2)] })).toBe(1);
    expect(built({ entries: [script(TURN, 2, 'assets/Turn.ts')] })).toBe(1);
    expect(built({ removed: [TURN] })).toBe(1);
    expect(built({ removed: [brick.id] })).toBe(0);
  });

  it('builds nothing for a project without a script', async () => {
    const { build } = await windowOn({ assets: [brick], documents: {} });
    expect(build).not.toHaveBeenCalled();
  });
});

describe('the window’s asset cache', () => {
  it('keeps Three Studio’s idle budget, from the settings loaded and at each change', async () => {
    const host = testHost({ 'settings:application': { 'editor.assetCache.idleBudget': 64 } });
    const services = testServices({ registries, host: host.bridge });
    expect(services.project.cache.idleBudget).toBe(256 * 1024 * 1024);

    await services.settings.load();
    expect(services.project.cache.idleBudget).toBe(64 * 1024 * 1024);

    host.fire('settings:changed', { 'editor.assetCache.idleBudget': 32 });
    expect(services.project.cache.idleBudget).toBe(32 * 1024 * 1024);
  });
});
