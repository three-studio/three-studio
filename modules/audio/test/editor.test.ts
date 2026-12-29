import {
  audioSourceType,
  createAudioListenerEntity,
  createAudioSourceEntity,
  type AudioSettings,
} from '@three-studio/audio/core';
import {
  ASSET_MANIFEST_VERSION,
  assertDefined,
  createAssetId,
  createEntity,
  findComponent,
  type AssetEntry,
  type AssetSettings,
} from '@three-studio/core';
import { createLight } from '@three-studio/render3d/core';
import { Volume2 } from 'lucide-react';
import { createElement, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { assetKindMime } from '../../../packages/editor/src/assets/assetDrag';
import { currentContext } from '../../../packages/editor/src/commands/command';
import { acceptsAssetDrag, placeAsset } from '../../../packages/editor/src/commands/placeEntity';
import { assetFace } from '../../../packages/editor/src/panels/project/face';
import { selectSelection } from '../../../packages/editor/src/services/documents';
import { ServicesContext } from '../../../packages/editor/src/servicesContext';
import { addMenuGroups } from '../../../packages/editor/src/shell/addMenu';
import { toolbarItems } from '../../../packages/editor/src/shell/toolbars';
import { markerRules } from '../../../packages/editor/src/viewport/overlay/markerStyles';
import { seed, testServices } from '../../../packages/editor/test/services';
import { audioService } from '../src/editor/service';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });

/*
 * Where sounds show in the editor, each as it stood when audio was the
 * kernel's: its submenu of Add, its two markers, its icons in the Hierarchy, its
 * clips in the Project panel and what a drop of one places, now registered from here.
 */

describe('audio among the types the editor knows', () => {
  it('stands where it did, after the camera and before a prefab’s instance', () => {
    const types = registries.components.values().map(({ id }): string => id);
    expect(types.slice(types.indexOf('camera'), types.indexOf('prefabInstance') + 1)).toEqual([
      'camera',
      'audioSource',
      'audioListener',
      'prefabInstance',
    ]);
  });

  it('is one submenu of Add for its two types, the source above the listener', () => {
    const groups = addMenuGroups(registries.addMenu);

    expect(groups.map((group) => group.label)).toEqual(['Mesh', 'Light', 'Camera', 'Audio']);
    expect(groups[3]?.entries.map((entry) => entry?.label)).toEqual(['Audio Source', 'Audio Listener']);
  });

  it('marks a source and an ear in one green, and yields to a light', () => {
    const rules = markerRules(registries.overlays);
    const speaker = createAudioSourceEntity();
    const ear = createAudioListenerEntity();
    const lamp = createEntity('Lamp', [audioSourceType.create(), createLight('point')]);
    const scene = sceneWith([speaker, ear, lamp]);

    expect(rules.markedTypes).toEqual(['camera', 'light', 'audioSource', 'audioListener']);
    expect(rules.markerStyleFor(scene, speaker.entity.id)).toEqual({ color: 0x6ee7a8, pixels: 9, order: 3 });
    expect(rules.markerStyleFor(scene, ear.entity.id)).toEqual({ color: 0x6ee7a8, pixels: 9, order: 4 });
    expect(rules.markerStyleFor(scene, lamp.entity.id)).toEqual({ color: 0xffd25e, pixels: 11, order: 2 });
    expect(rules.drawsNothing(scene, speaker.entity.id)).toBe(true);
  });

  it('gives their rows a speaker, ranked after the camera’s', () => {
    const ranked = [...registries.icons.values()].sort((a, b) => a.order - b.order);

    expect(ranked.map(({ id }) => id)).toEqual(['prefabInstance', 'light', 'camera', 'audioSource', 'audioListener']);
    expect(ranked.filter(({ icon }) => icon === Volume2).map(({ id }) => id)).toEqual(['audioSource', 'audioListener']);
  });

  it('puts the audition’s volume in the Project panel’s bar', () => {
    const [item, ...others] = toolbarItems(registries, 'project.view');
    const show = assertDefined(item, 'the volume').show;
    if (!('component' in show)) throw new Error('the volume is a control');

    expect(others).toEqual([]);
    const drawn = renderToStaticMarkup(createElement(ServicesContext.Provider, { value: services }, createElement(show.component)));
    expect(drawn).toContain('aria-label="Audition volume"');
    expect(drawn).toContain(`value="${audioService.of(services).store.getState().volume}"`);
  });
});

function clip(settings: AssetSettings): AssetEntry {
  return {
    id: createAssetId(),
    name: 'Step',
    kind: 'audio',
    path: 'assets/audio/Step.wav',
    folder: '',
    sizeBytes: 1,
    modifiedAt: 1,
    importedAt: 1,
    hash: 'h',
    settings,
    importedPath: null,
  };
}

const fresh: AudioSettings = { kind: 'audio', loadMode: 'decode', gain: 1, forceMono: false, facts: null };

describe('a clip in the Project panel', () => {
  const face = (settings: AssetSettings) => assetFace(registries.assetKindViews, services.console, clip(settings));

  it('says its length, channels and rate under its name, once its sidecar knows them', () => {
    expect(face(fresh).detail).toBeNull();
    expect(face({ ...fresh, facts: { seconds: 63.4, channels: 1, sampleRate: 44_100 } }).detail).toBe('1:03 · mono · 44 kHz');
  });

  it('has a tile of its own, with its shape and its audition', () => {
    const { picture } = face(fresh);
    expect(isValidElement(picture)).toBe(true);
    expect(renderToStaticMarkup(createElement(ServicesContext.Provider, { value: services }, picture))).toContain('<canvas');
  });

  it('is placed as an audio source where it is let go, wearing its name', () => {
    const chime = clip(fresh);
    seed(services.assets.store, { manifest: { version: ASSET_MANIFEST_VERSION, refused: [], assets: [chime], folders: [] } });

    placeAsset(registries.assetKindViews, currentContext(registries, services), chime.id, { point: [0, 1, 0] });

    const placed = assertDefined(selectSelection(services.documents.store.getState())[0], 'the entity a drop selected');
    const content = services.documents.content();
    expect(content.entities.get(placed)).toMatchObject({ name: 'Step', transform: { position: [0, 1, 0] } });
    expect(findComponent(content, placed, 'audioSource')?.assetId).toBe(chime.id);
    expect(acceptsAssetDrag(registries.assetKindViews, [assetKindMime('audio')])).toBe(true);
  });
});
