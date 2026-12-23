import { assetUrl, type AssetEntry, type AssetSettings } from '@three-studio/core';
import type { EditorServices } from '../../services/services';
import type { PreviewFacts } from './facts';

/**
 * What a preview shows: a file not yet imported, read at its URL, its draft
 * applied as it changes; or an imported asset, as it was imported — a model held
 * through the project's cache, so one the scene draws is not loaded twice.
 */
export type PreviewSource = { readonly url: string } | { readonly asset: AssetEntry };

/** Where a source's file is read, for a surface that reads it as a file: an image, a sound. */
export function previewUrl(source: PreviewSource): string {
  return 'url' in source ? source.url : assetUrl(source.asset.path, source.asset.hash);
}

/**
 * One way of showing a file, imported or not yet: a model gets a
 * scene it can be turned around in, an image gets drawn, a sound gets played.
 * They share only this interface, because they share nothing else; a kind's
 * view hands one out (`AssetKindView.preview`), and the dialog is written
 * against it, so a module's kind brings its own.
 */
export interface PreviewSurface {
  /**
   * Attaches to the element and reads the file `source` names.
   *
   * Resolves with what it learned, which is the same pass that produced the
   * picture — a model's bounding box is not worth a second load. The services
   * for what a surface shares with the window: the model preview draws through
   * the window's one viewport.
   */
  open(container: HTMLElement, source: PreviewSource, services: EditorServices): Promise<PreviewFacts | null>;

  /** Re-applies what the author changed, without reading the file again. */
  update?(settings: AssetSettings): void;

  dispose(): void;
}
