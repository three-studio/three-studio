import * as audioBackend from '@three-studio/audio/backend';
import * as audioCore from '@three-studio/audio/core';
import { audioKind, type AudioSettings, type ClipFacts } from '@three-studio/audio/core';
import {
  activateCore,
  assetKindInfo,
  decodeAssetSettings,
  defaultSettings,
  fixedId,
  importerForFile,
  type StagedFile,
} from '@three-studio/core';
import { activateBackend, createBackendRegistries, type BackendRegistries } from '@three-studio/project';
import { describe, expect, it } from 'vitest';
import { applySettingsToKin, createRows, updateRowSettings } from '../../../packages/editor/src/import/plan';
import { hashFile } from '../../../packages/project/src/assets/assetFiles';
import { assetsFolder, openAssets, sidecarOf, write, writeAsset } from '../../../packages/project/test/assetsFolder';
import { clipFacts } from '../src/editor/importPreview';
import { gameRegistries } from './registries';

/*
 * A clip from its file to its sidecar: what claims it, what its settings hold,
 * and what only decoding it says — its length, its channels, its rate —, which
 * belongs to that file and to no other.
 */

const registries = gameRegistries();

/** The backend's registries with audio in them, activated as the main process does: layer by layer, the kernel first. */
function projectRegistries(): BackendRegistries {
  const made = createBackendRegistries();
  activateCore(made);
  audioCore.activate(made);
  activateBackend(made);
  audioBackend.activate(made);
  return made;
}

describe('a sound file', () => {
  it('is audio’s to import, by its extension, into its folder', () => {
    expect(importerForFile(registries, 'step.wav')).toMatchObject({ id: 'audio', label: 'Audio' });
    expect(assetKindInfo(registries).get('audio')).toMatchObject({
      directory: 'audio',
      extensions: ['mp3', 'ogg', 'wav', 'm4a', 'aac', 'flac', 'opus'],
    });
  });

  it('starts decoded, at its own gain, with nothing known of it', () => {
    const settings = { kind: 'audio', loadMode: 'decode', gain: 1, forceMono: false, facts: null };
    expect(defaultSettings(registries, 'audio', 'step.wav')).toEqual(settings);
    expect(decodeAssetSettings(registries, settings)).toEqual({ ok: true, value: settings });
  });

  it('keeps its facts when it has them', () => {
    const settings = { kind: 'audio', loadMode: 'decode', gain: 1, forceMono: false, facts: { seconds: 2.5, channels: 2, sampleRate: 48_000 } };
    expect(decodeAssetSettings(registries, settings)).toEqual({ ok: true, value: settings });
  });
});

describe('what a clip turned out to be', () => {
  const intro: ClipFacts = { seconds: 93.4, channels: 2, sampleRate: 48_000 };
  const stinger: ClipFacts = { seconds: 1.2, channels: 2, sampleRate: 48_000 };

  it('is said above its settings, and settled into them', () => {
    const facts = clipFacts({ seconds: 3.2, channels: 1, sampleRate: 44_100 });

    expect(facts.describe(audioKind.create())).toEqual(['0:03 · mono · 44 kHz']);
    expect(facts.settle?.(audioKind.create())).toEqual({
      ...audioKind.create(),
      facts: { seconds: 3.2, channels: 1, sampleRate: 44_100 },
    });
  });

  it('stays its own when its settings go to the other clips of an import', () => {
    // Read when the preview decoded *that* file. Copied onto forty others they
    // would put a confident, wrong duration on every tile in the Project panel,
    // and nothing downstream could tell it was invented.
    const staged = (id: string, facts: ClipFacts): StagedFile => ({
      id,
      fileName: `${id}.wav`,
      sourcePath: `/tmp/${id}.wav`,
      sizeBytes: 10,
      importerId: fixedId('importer', 'audio'),
      kind: 'audio',
      formatLabel: 'Audio',
      settings: { ...audioKind.create(), facts },
      conflict: null,
      companions: [],
    });
    const louder: AudioSettings = { ...audioKind.create(), gain: 0.5, facts: intro };
    const rows = updateRowSettings(createRows([staged('intro', intro), staged('stinger', stinger)]), 'intro', louder);

    const applied = applySettingsToKin(registries.assetKinds, rows, 'intro').map((row) => row.settings);

    expect(applied).toEqual([louder, { ...louder, facts: stinger }]);
  });

  it('is unknown once its file is replaced: its length was the old file’s, its gain is the author’s', async () => {
    const project = projectRegistries();
    const root = await assetsFolder();
    const settings = { gain: 0.5, facts: { seconds: 1.5, channels: 2, sampleRate: 44_100 } };
    const file = await writeAsset(root, 'audio/step.mp3', 'a step', 'clip-step', 'audio', settings, project);
    const { index, at } = await openAssets(project, root);
    expect((await at('audio/step.mp3')).settings).toMatchObject(settings);

    await write(root, 'audio/step.mp3', 'another step');
    await index.settled();

    expect((await at('audio/step.mp3')).settings).toEqual({ ...audioKind.create(), gain: 0.5 });
    expect(await sidecarOf(file)).toMatchObject({ hash: await hashFile(file), settings: { gain: 0.5, facts: null } });
  });
});
