import type { WebGPURenderer } from 'three/webgpu';
import type { RendererBackend } from '../RendererFactory';
import type { Game } from './Game';

/*
 * The player saying that it runs, and on what — or what it failed on.
 *
 * One DOM event, because a page the editor serves to a phone has a script
 * listening for it, and an exported build has none: an event nobody hears
 * costs nothing, and the player learns nothing about devices. A listener names
 * the event itself, which `WindowEventMap` types: it takes from here types
 * alone, and carries neither three nor the runtime.
 */

export type PlayerAnnouncement =
  | {
      readonly state: 'running';
      readonly backend: RendererBackend;
      readonly renderer: WebGPURenderer;
      readonly game: Game;
      /** Does what the Play button does — once, whoever asks first. */
      readonly start: () => void;
    }
  | { readonly state: 'failed'; readonly error: string };

export function announcePlayer(detail: PlayerAnnouncement, target: EventTarget = window): void {
  target.dispatchEvent(new CustomEvent('three-studio:player' satisfies keyof WindowEventMap, { detail }));
}

declare global {
  interface WindowEventMap {
    'three-studio:player': CustomEvent<PlayerAnnouncement>;
  }
}
