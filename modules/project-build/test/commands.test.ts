import { assertDefined } from '@three-studio/core';
import type { EditorServices } from '@three-studio/editor';
import { contributedName } from '@three-studio/host-api';
import { BUILD_CHANNELS, type ExportResult } from '@three-studio/project-build/host-api';
import { describe, expect, it, vi } from 'vitest';
import { addEntity } from '../../../packages/editor/src/commands/sceneCommands';
import { testHost, testServices } from '../../../packages/editor/test/services';
import * as samples from '../../../test/samples/core';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { exportProject, openBuild } from '../src/editor/commands';
import { sampledRegistries } from './windowRegistries';

const registries = sampledRegistries();

/*
 * The export reads the project off disk and never saves on the author's
 * behalf, so an edit made since the last save is not in the build. It used to
 * say nothing about it: the build simply did not look like the editor.
 */

function result(): ExportResult {
  return {
    profile: { id: 'web', name: 'Web' },
    outputDir: '/tmp/build',
    sceneCount: 1,
    assetCount: 2,
    size: {
      total: 10,
      player: 7,
      scenes: 0,
      assets: { texture: 0, 'sample.program': 3 },
    },
    modules: [{ id: 'sparks', because: 'a scene or a prefab holds a spark' }],
    warnings: [],
  };
}

/** The toast the export is told in, which is the last a window's services hold. */
const toastOf = (services: EditorServices) =>
  assertDefined(services.notifications.store.getState().toasts.at(-1), 'the export’s toast');

/**
 * Only what packaging reaches. No `project:save`: a call to it would be
 * refused, which is the test that the export never saves on its own.
 */
const RUN = contributedName(BUILD_CHANNELS.run.name);

const editorWindow = () => testServices({ registries, host: testHost({ [RUN]: result() }).bridge });

describe('packaging a window with unsaved edits', () => {
  it('says the build was made from the saved files', async () => {
    const services = editorWindow();
    addEntity(services.documents, samples.boxEntity());
    exportProject(registries, services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('warning'));
    expect(toastOf(services).details).toMatch(/unsaved changes\. The build was made from the saved files/);
    // Still unsaved: the export never writes the scene for the author.
    const { scene } = services.documents.store.getState();
    expect(scene.savedRevision).not.toBe(scene.revision);
  });

  it('says nothing of the kind when everything is saved', async () => {
    const services = editorWindow();
    exportProject(registries, services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('success'));
    expect(toastOf(services).details).not.toMatch(/unsaved/);
  });

  it('reports what shipped, a row per kind that weighs something, one that ships as one file among them, then its modules', async () => {
    const services = editorWindow();
    exportProject(registries, services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('success'));
    const { description, details } = toastOf(services);
    expect(description).toBe('10 B · 1 scene · 2 assets');
    expect(String(details).split('\n').map((line) => line.replace(/ {2,}/, ' '))).toEqual([
      'Player 7 B',
      'Programs 3 B',
      expect.stringMatching(/^-+$/),
      'Total 10 B',
      '',
      'sparks a scene or a prefab holds a spark',
      '',
      '/tmp/build',
    ]);
  });

  it('says why a build was refused, not which call was: the first line, and the rest behind the disclosure', async () => {
    const refusal = 'Scripts did not compile:\nassets/scripts/Spin.ts:3:15 — Unexpected ";"';
    const { bridge } = testHost({
      [RUN]: () => {
        // As Electron rethrows a handler's error in the window.
        throw new Error(`Error invoking remote method '${RUN}': AssetError: ${refusal}`);
      },
    });
    const services = testServices({ registries, host: bridge });
    exportProject(registries, services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('error'));
    expect(toastOf(services)).toMatchObject({ title: 'Packaging failed', description: 'Scripts did not compile:', details: refusal });
  });
});

describe('Package…', () => {
  it('opens its dialog through the window, whole', () => {
    const services = editorWindow();
    openBuild.run(currentContext(registries, services));
    expect(services.ui.store.getState().dialog?.id).toBe('project-build');
  });
});
