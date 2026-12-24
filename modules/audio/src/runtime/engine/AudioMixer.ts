import { AUDIO_BUSES, type AudioBus } from '@three-studio/audio/core';
import type { AudioContextLike, GainNodeLike } from './AudioContextLike';
import { rampTo } from './param';

/** What an author can do to a bus. */
export interface BusState {
  volume: number;
  mute: boolean;
  solo: boolean;
}

/** The mixer's nodes, and the context they were made on. */
interface MixerNodes {
  readonly context: AudioContextLike;
  readonly root: GainNodeLike;
  readonly buses: ReadonlyMap<AudioBus, GainNodeLike>;
}

/**
 * One gain node per bus, all under a root, and the root under the destination.
 *
 * Flat on purpose: `AudioBus` is a fixed enum today, and a graph the
 * author has to build buys nothing until there are effects to route through.
 * `'master'` is a bus like the others — the default for a source with no
 * opinion — and **not** the output node. The output node is the root, which is
 * what `masterVolume` and the mute act on, and what a second mixer on the same
 * context uses to stay independent of this one.
 *
 * The final volume of a sound is a **product**: its own volume, the asset's
 * imported gain, its bus, and the root. Nothing here adds.
 *
 * Its values are its own and its nodes are made from them at the first voice: a
 * game has a mixer whether or not it ever makes a sound, and one that does not
 * opens no output.
 */
export class AudioMixer {
  private nodes: MixerNodes | null = null;
  private readonly buses: ReadonlyMap<AudioBus, BusState> = new Map(
    AUDIO_BUSES.map((bus) => [bus, { volume: 1, mute: false, solo: false }]),
  );
  private masterVolume = 1;
  private masterMuted = false;
  private suspended = false;

  /** Where a voice on this bus connects, on `context`. Falls back to `master` for an id we do not know. */
  input(bus: AudioBus, context: AudioContextLike): GainNodeLike {
    this.nodes ??= this.build(context);
    const { root, buses } = this.nodes;
    return buses.get(bus) ?? buses.get('master') ?? root;
  }

  state(bus: AudioBus): Readonly<BusState> | undefined {
    return this.buses.get(bus);
  }

  setVolume(bus: AudioBus, volume: number): void {
    const state = this.buses.get(bus);
    if (!state) return;
    state.volume = Math.max(0, volume);
    this.applyBuses();
  }

  setMute(bus: AudioBus, mute: boolean): void {
    const state = this.buses.get(bus);
    if (!state) return;
    state.mute = mute;
    this.applyBuses();
  }

  /**
   * Solo is a property of the *set*, not of one bus: the moment anything is
   * soloed every bus that is not goes silent. Applied over all of them rather
   * than on the one that changed, because that is the only way the other four
   * find out.
   */
  setSolo(bus: AudioBus, solo: boolean): void {
    const state = this.buses.get(bus);
    if (!state) return;
    state.solo = solo;
    this.applyBuses();
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, volume);
    this.applyRoot();
  }

  setMasterMute(mute: boolean): void {
    this.masterMuted = mute;
    this.applyRoot();
  }

  /**
   * Silences everything for a reason that is not the author's.
   *
   * A separate flag from `setMasterMute`, and the separation is the whole point:
   * a paused game and a backgrounded tab both go quiet through here, and if they
   * shared the mute a game that had deliberately muted itself would come back
   * unmuted the moment the tab was focused again.
   */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    this.applyRoot();
  }

  /** What a bus is worth right now: its volume, unless it is muted or another is soloed. */
  busGain(bus: AudioBus): number {
    const state = this.buses.get(bus);
    if (state === undefined || state.mute || (!state.solo && this.anySolo())) return 0;
    return state.volume;
  }

  /**
   * What the output of the whole mixer is worth right now. Not the `master`
   * bus, which is one of the five a source can be routed to.
   */
  rootGain(): number {
    return this.masterMuted || this.suspended ? 0 : this.masterVolume;
  }

  dispose(): void {
    if (this.nodes === null) return;
    for (const input of this.nodes.buses.values()) input.disconnect();
    this.nodes.root.disconnect();
    this.nodes = null;
  }

  private build(context: AudioContextLike): MixerNodes {
    const root = context.createGain();
    root.gain.value = this.rootGain();
    root.connect(context.destination);
    const buses = new Map<AudioBus, GainNodeLike>();
    for (const bus of this.buses.keys()) {
      const input = context.createGain();
      input.gain.value = this.busGain(bus);
      input.connect(root);
      buses.set(bus, input);
    }
    return { context, root, buses };
  }

  private anySolo(): boolean {
    for (const state of this.buses.values()) if (state.solo) return true;
    return false;
  }

  private applyBuses(): void {
    if (this.nodes === null) return;
    const { context, buses } = this.nodes;
    for (const [bus, input] of buses) rampTo(input.gain, this.busGain(bus), context.currentTime);
  }

  private applyRoot(): void {
    if (this.nodes === null) return;
    rampTo(this.nodes.root.gain, this.rootGain(), this.nodes.context.currentTime);
  }
}
