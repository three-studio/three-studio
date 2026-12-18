import type { StudioBridge } from '@three-studio/host-api';
import type { OverlayStack } from '@three-studio/ui';
import type { PlayService } from '../services/play';

/**
 * The window's services but the viewport's own: what the viewport, and Play
 * inside it, are made with.
 *
 * `EditorServices` extends it with the viewport service, which makes the
 * viewport. Were the viewport handed `EditorServices`, the types alone would
 * close a loop — the services name the viewport service, which names the
 * viewport, which names the services — so everything the viewport reaches takes
 * this instead, as it takes `ViewportRegistries` for the same reason.
 */
export interface ViewportServices {
  /** The host's client, which the preload built and the root hands over. */
  readonly host: StudioBridge;
  /** Every surface that covers the window — a dialog, a menu, the asset picker. */
  readonly overlays: OverlayStack;
  /** Play, Pause and Stop, the running game's facts, and what a Play tunes. */
  readonly play: PlayService;
}
