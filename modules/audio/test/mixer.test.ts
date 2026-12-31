import { AUDIO_BUSES } from '@three-studio/audio/core';
import { describe, expect, it } from 'vitest';
import { AudioMixer } from '../src/runtime/engine/AudioMixer';
import { FakeContext } from './fakeContext';

/*
 * The mixer is five gain nodes and a root, and everything worth asserting about
 * it is a number: what a bus is worth once it is muted, what the other four are
 * worth once one of them is soloed, and that the root is not the `master` bus.
 *
 * That distinction is the one a reader gets wrong first. `master` is a bus a
 * source can be routed to, like `sfx`. The root is the output of the whole
 * mixer, and it is what `masterVolume` acts on.
 */

/** A mixer, and the nodes its first voice has it make. */
function mixer() {
  const context = new FakeContext();
  const built = new AudioMixer();
  return {
    context,
    mixer: built,
    /** What a voice on `master` is handed, all of the nodes made for it. */
    connect: () => built.input('master', context),
    nodeGain: (index: number) => context.gains[index]?.gain.target,
  };
}

describe('AudioMixer', () => {
  it('builds one gain per bus, all under a root that reaches the destination, once a voice needs one', () => {
    const { context, connect } = mixer();
    expect(context.gains).toHaveLength(0);

    connect();
    connect();
    // The root, then one per bus.
    const [root, ...buses] = context.gains;
    expect(buses).toHaveLength(AUDIO_BUSES.length);
    expect(root?.outputs.has(context.destination)).toBe(true);
    for (const bus of buses) expect(bus.outputs).toEqual(new Set([root]));
  });

  it('makes its nodes at the volumes it was given before', () => {
    const { mixer: built, connect, nodeGain } = mixer();
    built.setMasterVolume(0.5);
    built.setVolume('music', 0.4);
    built.setMute('sfx', true);
    connect();

    expect(nodeGain(0)).toBe(0.5); // root
    expect(nodeGain(2)).toBe(0.4); // music, second bus after master
    expect(nodeGain(3)).toBe(0); // sfx
    expect(nodeGain(4)).toBe(1); // ui
  });

  it('makes them silent under a game its host already holds', () => {
    const { mixer: built, connect, nodeGain } = mixer();
    built.setSuspended(true);
    connect();
    expect(nodeGain(0)).toBe(0);

    built.setSuspended(false);
    expect(nodeGain(0)).toBe(1);
  });

  it('routes an unknown bus id to master rather than dropping the sound', () => {
    const { mixer: built, context, connect } = mixer();
    // What a script passes is whatever it wrote: nothing typed it.
    expect(Reflect.apply(built.input, built, ['nowhere', context])).toBe(connect());
  });

  it('mutes a bus without forgetting the volume it had', () => {
    const { mixer: built } = mixer();
    built.setVolume('music', 0.4);
    built.setMute('music', true);
    expect(built.busGain('music')).toBe(0);

    built.setMute('music', false);
    expect(built.busGain('music')).toBe(0.4);
  });

  it('silences every bus that is not soloed, and only while something is', () => {
    const { mixer: built } = mixer();
    built.setVolume('sfx', 0.5);
    built.setSolo('music', true);

    expect(built.busGain('music')).toBe(1);
    expect(built.busGain('sfx')).toBe(0);
    expect(built.busGain('ui')).toBe(0);

    built.setSolo('music', false);
    expect(built.busGain('sfx')).toBe(0.5);
  });

  it('keeps the root and the master bus apart', () => {
    const { mixer: built } = mixer();
    built.setMasterVolume(0.25);
    built.setVolume('master', 0.5);

    expect(built.rootGain()).toBe(0.25);
    expect(built.busGain('master')).toBe(0.5);
  });

  it('writes the numbers onto the nodes, not just into its own bookkeeping', () => {
    const { mixer: built, connect, nodeGain } = mixer();
    connect();
    built.setMasterVolume(0.25);
    built.setVolume('music', 0.4);
    built.setMute('sfx', true);

    expect(nodeGain(0)).toBe(0.25); // root
    expect(nodeGain(2)).toBe(0.4); // music, second bus after master
    expect(nodeGain(3)).toBe(0); // sfx
  });

  it('mutes the root without touching any bus', () => {
    const { mixer: built } = mixer();
    built.setVolume('music', 0.8);
    built.setMasterMute(true);

    expect(built.rootGain()).toBe(0);
    expect(built.busGain('music')).toBe(0.8);
  });
});
