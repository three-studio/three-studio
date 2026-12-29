import {
  createEmptyScene,
  defaultSettings,
  fixedId,
  serializeScene,
  type AssetEntry,
  type OpenProject,
  type ProjectContents,
  type RefusedFile,
} from '@three-studio/core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { sampledRegistries } from './registries';
import { assetsHost, opened, testHost, testServices, type HeldAssets } from './services';

const registries = sampledRegistries();

describe('a project opened in the window', () => {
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
  const base = opened(serializeScene(registries, { ...createEmptyScene(), id: MAIN }));
  const { project: file, scenes, refusedScenes } = base;
  const contents: ProjectContents = { project: file, scenes, refusedScenes };

  const brick: AssetEntry = {
    id: fixedId('asset', 'brick'),
    name: 'brick',
    kind: 'sample.tuning',
    path: 'assets/brick.tuning.json',
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: '1',
    settings: defaultSettings(registries, 'sample.tuning'),
    importedPath: null,
  };

  /** A refused file, as the scan names it. */
  const refusal = (path: string, message = 'is not JSON'): RefusedFile => ({
    path,
    diagnostics: [{ code: 'field.invalid', message, path: [] }],
  });

  async function windowOn(held: HeldAssets = {}, open: OpenProject = base) {
    const host = assetsHost(
      () => held,
      () => ({ 'project:saveScene': undefined }),
    );
    const services = testServices({ registries, host: host.bridge });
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
      { assets: [brick], refused: [old], documents: { 'sample.tuning': { brick: '{"version":99}' } } },
      { ...base, refusedScenes: [refusal('scenes/Old.scene.json')] },
    );
    expect(named()).toEqual(['scenes/Old.scene.json', 'assets/old.png.meta.json', 'assets/brick.tuning.json']);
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
