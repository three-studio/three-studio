import {
  PROJECT_FORMAT_VERSION,
  createEmptyScene,
  fixedId,
  serializeScene,
  type OpenProject,
} from '@three-studio/core';
import { scriptTypings } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

const registries = builtInRegistries();

/*
 * A project the window opens is the window's from then on: the scripts' typings
 * are written into it from the registries the window runs, the only place that
 * knows what a module gives scripts, since the main process activates core
 * alone.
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
    'assets:readLibraries': pending,
    'scripts:build': pending,
    'scripts:writeTypings': undefined,
  });
}

describe('a project opened in the window', () => {
  it('has the main process write the script typings of the registries the window runs, once', () => {
    const window = host();
    const { project } = testServices({ registries, host: window.bridge });

    project.adopt(opened(serializeScene(registries, createEmptyScene())));

    const typings = window.invoked.filter(([name]) => name === 'scripts:writeTypings');
    expect(typings).toEqual([['scripts:writeTypings', [scriptTypings(registries)]]]);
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
