import {
  AUDIO_BUSES,
  audioListenerType,
  audioSourceType,
  createAudioListenerEntity,
  createAudioSourceEntity,
} from '@three-studio/audio/core';
import {
  componentAssets,
  createEntity,
  decodeScene,
  findComponent,
  fixedId,
  isPlaceable,
  serializeScene,
  unwrap,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { sceneWith } from '../../../packages/core/test/fixtures';
import { gameRegistries } from './registries';

const registries = gameRegistries();

/** A scene file of one entity, a component's type and one of its fields written over in it. */
function writtenWith(type: 'audioSource' | 'audioListener', field: string, value: unknown) {
  const definition = type === 'audioSource' ? audioSourceType : audioListenerType;
  const template = createEntity('Speaker', [definition.create()]);
  const file = JSON.parse(serializeScene(registries, sceneWith([template])));
  const [id] = Object.keys(file.components[type][template.entity.id]);
  file.components[type][template.entity.id][id ?? ''][field] = value;
  return { text: JSON.stringify(file), at: `components.${type}.${template.entity.id}.${id}.${field}` };
}

describe('an audio source', () => {
  it('starts as it did, fully positional and on the effects bus, with no clip', () => {
    expect(audioSourceType.create()).toEqual({
      id: expect.any(String),
      type: 'audioSource',
      assetId: null,
      volume: 1,
      pitch: 1,
      detune: 0,
      mute: false,
      loop: false,
      playOnStart: false,
      startOffset: 0,
      delay: 0,
      fadeIn: 0,
      fadeOut: 0,
      priority: 128,
      bus: 'sfx',
      spatialBlend: 1,
      distanceModel: 'inverse',
      refDistance: 1,
      maxDistance: 50,
      rolloffFactor: 1,
      coneInnerAngle: 360,
      coneOuterAngle: 360,
      coneOuterGain: 0,
    });
    expect(AUDIO_BUSES).toEqual(['master', 'music', 'sfx', 'ui', 'ambience']);
    expect(componentAssets(registries, audioSourceType.create())).toEqual([null]);
  });

  it('refuses a bus this build does not know, naming where', () => {
    const { text, at } = writtenWith('audioSource', 'bus', 'voice');

    expect(() => unwrap(decodeScene(registries, text), 'Scene file')).toThrow(
      `${at}: expected one of "master", "music", "sfx", "ui", "ambience"`,
    );
  });
});

describe('an audio listener', () => {
  it('starts hearing everything at full volume', () => {
    expect(audioListenerType.create()).toEqual({ id: expect.any(String), type: 'audioListener', masterVolume: 1 });
  });

  it('comes back from a file as it was', () => {
    const ear = createEntity('Ear', [{ ...audioListenerType.create(), masterVolume: 0.25 }]);
    const scene = unwrap(decodeScene(registries, serializeScene(registries, sceneWith([ear]))), 'Scene file');

    expect(findComponent(scene, ear.entity.id, 'audioListener')).toEqual(ear.components[0]);
  });

  it('refuses a volume that is no number, naming where', () => {
    const { text, at } = writtenWith('audioListener', 'masterVolume', 'loud');

    expect(() => unwrap(decodeScene(registries, text), 'Scene file')).toThrow(`${at}: expected a finite number`);
  });
});

describe('an entity made of a sound', () => {
  it('carries the clip it was made from, and wears its name', () => {
    const clip = fixedId('asset', 'clip-7');
    const template = createAudioSourceEntity(clip, 'footstep');
    expect(template.entity.name).toBe('footstep');
    expect(template.components[0]).toMatchObject({ type: 'audioSource', assetId: clip });
  });

  it('is a plain Audio Source when nothing was dropped on it', () => {
    const template = createAudioSourceEntity();
    expect(template.entity.name).toBe('Audio Source');
    expect(template.components[0]).toMatchObject({ assetId: null });
  });

  it('places like anything else, because a sound is somewhere', () => {
    // The falloff is the whole point of a positional source; an entity that
    // ignored where it was dropped would put every clip at the origin.
    expect(isPlaceable(registries, createAudioSourceEntity())).toBe(true);
    expect(isPlaceable(registries, createAudioListenerEntity())).toBe(true);
  });

  it('gives the ear its own entity, for a scene that wants it off the camera', () => {
    expect(createAudioListenerEntity().components[0]).toMatchObject({
      type: 'audioListener',
      masterVolume: 1,
    });
  });
});
