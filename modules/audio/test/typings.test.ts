import { reservedScriptNames, scriptTypings } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { importable, refusedBy } from '../../../apps/desktop/test/typingsProbe';
import { gameRegistries } from './registries';

/*
 * What a project's scripts are told of `this.audio`, compiled against what they
 * are given. The kernel's own half is held by the desktop app's test.
 */

const typings = scriptTypings(gameRegistries());

/** The typings' module under a name of its own: audio's sources, compiled beside it, import the runtime under its real one. */
const PUBLISHED = typings.replace("declare module '@three-studio/runtime'", "declare module 'published'");

const PROBE = `import type { AudioBus as PublishedBus, StudioAudio } from 'published';
import type { AudioApi } from ${importable('modules/audio/src/runtime/scriptMembers')};
import type { AudioBus } from '@three-studio/audio/core';

declare const audio: AudioApi;
declare const bus: AudioBus;
declare const publishedBus: PublishedBus;

export const a: StudioAudio = audio;
// Both ways, and this one alone: a closed union that gained a member nobody
// published would leave a script unable to name a bus that exists, and one
// that lost a member would let a script name a bus that does not.
export const b: PublishedBus = bus;
export const c: AudioBus = publishedBus;
`;

describe('what a script is told of audio', () => {
  it('compiles against what it is given', { timeout: 60_000 }, async () => {
    const sources = { '@three-studio/runtime': 'packages/runtime/src', '@three-studio/audio': 'modules/audio/src' };
    expect(await refusedBy(PUBLISHED, PROBE, sources)).toBe('');
    expect(await refusedBy(PUBLISHED, `${PROBE}export const d: PublishedBus = 'voice';\n`, sources)).toContain(
      `Type '"voice"' is not assignable to type 'AudioBus'`,
    );
  });

  it('is a member of every script, whose name no property of a script may take', () => {
    expect(typings.slice(typings.indexOf('export abstract class Behaviour {'))).toContain('readonly audio: StudioAudio;');
    expect(reservedScriptNames(gameRegistries().scriptMembers.values()).has('audio')).toBe(true);
  });
});
