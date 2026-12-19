import {
  assertDefined,
  createEmptyScene,
  createMeshEntity,
  type AssetKind,
} from '@three-studio/core';
import type { ExportResult } from '@three-studio/host-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runExport } from '../src/commands/exportCommands';
import type { EditorServices } from '../src/services/services';
import { addEntity } from '../src/commands/sceneCommands';
import { useDocumentStore } from '../src/state/documentStore';
import { usePrefabModeStore } from '../src/state/prefabModeStore';
import { builtInRegistries } from './registries';
import { testHost, testServices } from './services';

const registries = builtInRegistries();

/*
 * The export reads the project off disk and never saves on the author's
 * behalf, so an edit made since the last save is not in the build. It used to
 * say nothing about it: the build simply did not look like the editor.
 */

const KINDS: AssetKind[] = [
  'model',
  'texture',
  'material',
  'physicsMaterial',
  'prefab',
  'shader',
  'audio',
  'script',
];

function result(): ExportResult {
  return {
    outputDir: '/tmp/build',
    sceneCount: 1,
    assetCount: 0,
    scriptCount: 0,
    size: {
      total: 10,
      player: 10,
      scenes: 0,
      scripts: 0,
      assets: Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<AssetKind, number>,
    },
    warnings: [],
  };
}

/** The toast the export is told in, which is the last a window's services hold. */
const toastOf = (services: EditorServices) =>
  assertDefined(services.notifications.store.getState().toasts.at(-1), 'the export’s toast');

beforeEach(async () => {
  await usePrefabModeStore.getState().exit(testServices({ registries }));
  usePrefabModeStore.setState({ stack: [] });
  useDocumentStore.getState().replaceScene(createEmptyScene());
});

/**
 * Only what packaging reaches. No `project:save`: a call to it would be
 * refused, which is the test that the export never saves on its own.
 */
const editorWindow = () => testServices({ registries, host: testHost({ 'build:export': result() }).bridge });

describe('packaging a window with unsaved edits', () => {
  it('says the build was made from the saved files', async () => {
    addEntity(createMeshEntity('box'));

    const services = editorWindow();
    runExport(services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('warning'));
    expect(toastOf(services).details).toMatch(/unsaved changes\. The build was made from the saved files/);
    // Still unsaved: the export never writes the scene for the author.
    expect(useDocumentStore.getState().savedRevision).not.toBe(
      useDocumentStore.getState().revision,
    );
  });

  it('says nothing of the kind when everything is saved', async () => {
    const services = editorWindow();
    runExport(services);

    await vi.waitFor(() => expect(toastOf(services).kind).toBe('success'));
    expect(toastOf(services).details).not.toMatch(/unsaved/);
  });
});
