import type { AssetSettings } from '@three-studio/core';
import type { EditorServices } from '../../services/services';
import type { PreviewFacts } from './facts';

/**
 * One way of showing a file that has not been imported yet: a model gets a
 * scene it can be turned around in, an image gets drawn, a sound gets played.
 * They share only this interface, because they share nothing else; a kind's
 * view hands one out (`AssetKindView.preview`), and the dialog is written
 * against it, so a module's kind brings its own.
 */
export interface PreviewSurface {
  /**
   * Attaches to the element and reads the file at `url`.
   *
   * Resolves with what it learned, which is the same pass that produced the
   * picture — a model's bounding box is not worth a second load. The services
   * for what a surface shares with the window: the model preview draws through
   * the window's one viewport.
   */
  open(container: HTMLElement, url: string, services: EditorServices): Promise<PreviewFacts | null>;

  /** Re-applies what the author changed, without reading the file again. */
  update?(settings: AssetSettings): void;

  dispose(): void;
}
