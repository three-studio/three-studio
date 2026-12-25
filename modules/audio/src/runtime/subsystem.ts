import { fixedId, type Disposable } from '@three-studio/core';
import type { Subsystem, SubsystemDefinition, World } from '@three-studio/runtime';
import { provideAudio } from './audioOf';
import { EarPose } from './behaviours';
import { AudioEngine } from './engine/AudioEngine';

/**
 * Everything a world plays: its engine, the voices it retires once a frame,
 * and the ear when no entity carries one. Every game has one, which costs
 * nothing until a sound has opened the page's output.
 */
export const audioSubsystem: SubsystemDefinition = {
  id: fixedId('subsystem', 'audio'),
  // Before the scripts and the behaviours, which play through it: taken down
  // after them, it still answers a script's last `onDestroy`.
  order: 30,
  // After the behaviours' late hooks: a listener riding the player is placed
  // where the player ended the frame, and the camera the ear falls back to is
  // where its controller left it.
  phases: { lateUpdate: 100 },
  mounts: ['audioListener'],
  create: (world) => new AudioSubsystem(world),
};

class AudioSubsystem implements Subsystem {
  /**
   * How many Audio Listeners the world's document holds, counted as they mount
   * and unmount. None puts the ear on the camera the game is drawn through,
   * which is right far more often than it is wrong and much better than a
   * silent scene: a listener spawned takes the ear, and one destroyed gives it
   * back. Several is said.
   */
  private listeners = 0;
  private readonly ear = new EarPose();
  private readonly audio: AudioEngine;
  private readonly provided: Disposable;

  constructor(private readonly world: World) {
    this.audio = new AudioEngine({ assets: world.options.assets, onWarning: world.warn });
    this.provided = provideAudio(world, this.audio);
  }

  mount(): void {
    this.listeners += 1;
  }

  unmount(): void {
    this.listeners -= 1;
  }

  lateUpdate(): void {
    if (this.listeners === 0) this.ear.place(this.world.cameras.active);
    this.audio.update();
  }

  setSuspended(suspended: boolean): void {
    this.audio.setSuspended(suspended);
  }

  diagnose(): readonly string[] {
    // With several, the first to write each frame wins, and saying so is the
    // whole value of the line: two ears is a bug that sounds like a mixing
    // problem.
    if (this.listeners < 2) return [];
    return [
      `${this.listeners} entities carry an Audio Listener; only one ear is placed and the others are ignored.`,
    ];
  }

  dispose(): void {
    this.provided.dispose();
    this.audio.dispose();
  }
}
