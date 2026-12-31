import {
  PROJECT_FORMAT_VERSION,
  editorSnapMove,
  editorSnapScale,
  fixedId,
  renderingExposure,
  renderingShadows,
  scenesLoading,
  type ProjectFile,
  type Setting,
  type SettingsJson,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { saveSettings } from '../src/services/settings';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

/*
 * The window's settings: each project file the window takes on is read by
 * the registered settings, and what a view saves goes to its scope's file, the
 * settings named and no others.
 */

const registries = builtInRegistries();
const SCENE = fixedId('scene', 'main');

function file(settings: SettingsJson): ProjectFile {
  return { version: PROJECT_FORMAT_VERSION, name: 'Settings', engineVersion: '0.6.0', startScene: SCENE, settings };
}

describe('the settings service', () => {
  it('gives every setting its default until a project is taken on, then the project’s values', () => {
    const services = testServices({ registries });
    expect(services.settings.get(renderingShadows)).toBe(true);

    services.project.adoptContents({ project: file({ 'rendering.shadows': false, 'weather.wind': 3 }), scenes: [], refusedScenes: [] });

    expect(services.settings.get(renderingShadows)).toBe(false);
    expect(services.settings.get(renderingExposure)).toBe(renderingExposure.default);
    expect(services.settings.store.getState().project.get(renderingShadows)).toBe(false);
  });

  it('says a value its setting refuses in the Console, and keeps its default', () => {
    const services = testServices({ registries });

    services.settings.adoptProject({ 'rendering.exposure': 'bright' });

    expect(services.settings.get(renderingExposure)).toBe(renderingExposure.default);
    expect(services.console.store.getState().entries.at(-1)).toMatchObject({ level: 'error' });
  });

  it('saves the project’s settings named, through project.json, and takes on the file written', async () => {
    const written: unknown[] = [];
    const host = testHost({
      'project:setSettings': (change: SettingsJson) => {
        written.push(change);
        return file(change);
      },
    });
    const services = testServices({ registries, host: host.bridge });
    const loading = fixedId('scene', 'loading');

    await saveSettings(services, new Map<Setting<unknown>, unknown>([[scenesLoading, loading], [renderingShadows, false]]));

    expect(written).toEqual([{ 'scenes.loading': loading, 'rendering.shadows': false }]);
    expect(services.settings.get(scenesLoading)).toBe(loading);
    expect(services.project.store.getState().project?.settings).toEqual({ 'scenes.loading': loading, 'rendering.shadows': false });
  });

  it('reads Three Studio’s settings from the main process, and another window’s change as it comes', async () => {
    const host = testHost({ 'settings:application': { 'editor.snap.move': 0.25, 'weather.wind': 3 } });
    const services = testServices({ registries, host: host.bridge });
    expect(services.settings.get(editorSnapMove)).toBe(editorSnapMove.default);

    await services.settings.load();
    expect(services.settings.get(editorSnapMove)).toBe(0.25);

    host.fire('settings:changed', { 'editor.snap.scale': 0.5 });
    expect(services.settings.get(editorSnapMove)).toBe(editorSnapMove.default);
    expect(services.settings.get(editorSnapScale)).toBe(0.5);
  });

  it('keeps the defaults when the main process cannot be asked, and says so', async () => {
    const services = testServices({ registries });
    await services.settings.load();
    expect(services.settings.get(editorSnapMove)).toBe(editorSnapMove.default);
    expect(services.console.store.getState().entries.at(-1)?.text).toContain('Three Studio\'s settings could not be read');
  });

  it('saves each scope’s settings to its own file, and takes on what each then holds', async () => {
    const sent: unknown[] = [];
    const host = testHost({
      'project:setSettings': (change: SettingsJson) => {
        sent.push(['project', change]);
        return file(change);
      },
      'settings:setApplication': (change: SettingsJson) => {
        sent.push(['application', change]);
        return { ...change, 'weather.wind': 3 };
      },
    });
    const services = testServices({ registries, host: host.bridge });

    await saveSettings(services, new Map<Setting<unknown>, unknown>([[renderingShadows, false], [editorSnapMove, 2]]));

    expect(sent).toEqual([
      ['project', { 'rendering.shadows': false }],
      ['application', { 'editor.snap.move': 2 }],
    ]);
    expect(services.settings.get(renderingShadows)).toBe(false);
    expect(services.settings.get(editorSnapMove)).toBe(2);
  });

  it('sends nothing when nothing of the project changed', async () => {
    const host = testHost();
    const services = testServices({ registries, host: host.bridge });

    await saveSettings(services, new Map());

    expect(host.invoked).toEqual([]);
  });
});
