import { ASSET_META_SUFFIX } from '../schema';
import type { AssetKind, AssetSettings } from '../kind';
import type { AssetKindDefinition } from '../kindDefinition';
import type { ImporterId } from '../../ids';

/**
 * Reads a file sitting next to the one being imported, relative to it.
 *
 * Injected rather than imported: `core` depends on nothing, and least of all on
 * `node:fs`. The main process hands in a reader backed by the filesystem; a
 * test hands in a map. It is what lets the knowledge of how an `.obj` names its
 * material library live in `ObjImporter` instead of in the Electron process.
 *
 * Resolves to `null` when there is no such file, which is not an error: a model
 * naming a texture that was never copied still imports.
 */
export type TextReader = (relativePath: string) => Promise<string | null>;

/**
 * One file format the editor knows how to bring into a project.
 *
 * Every question about a file that does not need the file's bytes is answered
 * here: whether we take it, where it lands, what settings it starts with, and
 * which side files must come along. What the import dialog asks is its kind's
 * settings' schema.
 *
 * Deliberately *not* here: hashing, copying and sidecar writing, which need the
 * disk, and probing and preview, which need three. Those live in the process
 * that can do them and find their importer by `id`, so there is still one
 * answer per format even though it takes three layers to give it.
 */
export abstract class AssetImporter<S extends AssetSettings = AssetSettings> {
  /** Stable across versions: it keys the layers that cannot live in `core`. */
  abstract readonly id: ImporterId;
  /** The kind its files are: their settings' schema, their label. */
  protected abstract readonly definition: AssetKindDefinition<S>;
  /** Lowercase, no leading dot. */
  abstract readonly extensions: readonly string[];
  /** Where files of this kind land under `assets/` when nothing else is asked. */
  abstract readonly directory: string;

  /**
   * Double extensions, checked before `extensions`.
   *
   * A TSL material is a TypeScript module, so `.ts` alone cannot tell it from a
   * behaviour script — `.material.ts` can, and it reads clearly in a listing.
   */
  readonly suffixes: readonly string[] = [];

  get kind(): AssetKind {
    return this.definition.id;
  }

  /** Human name for the format, for the dialog's list: its kind's, unless a format says more. */
  get label(): string {
    return this.definition.label;
  }

  /**
   * Whether this importer takes the file.
   *
   * Order decides ties, and the order the importers are registered in is
   * explicit: the kernel's activation, then each module's, as the root lists them.
   */
  claims(fileName: string): boolean {
    const lower = fileName.toLowerCase();
    // A sidecar is bookkeeping, never an asset, whatever it ends in.
    if (lower.endsWith(ASSET_META_SUFFIX)) return false;
    if (this.suffixes.some((suffix) => lower.endsWith(suffix))) return true;
    return this.extensions.some((extension) => lower.endsWith(`.${extension}`));
  }

  /** Whether this importer takes the file by one of its double extensions, which wins over another's single one. */
  claimsBySuffix(fileName: string): boolean {
    const lower = fileName.toLowerCase();
    return !lower.endsWith(ASSET_META_SUFFIX) && this.suffixes.some((suffix) => lower.endsWith(suffix));
  }

  /**
   * The settings a freshly imported file starts with: its kind's defaults, and
   * what the name says beyond them — a model's format, a texture's HDR, a TSL
   * material.
   */
  defaultSettings(_fileName: string): S {
    return this.definition.create();
  }

  /**
   * Side files this format references, relative to the file itself.
   *
   * A `.gltf` names its buffers and images; an `.obj` names a `.mtl` which
   * names its maps. Copying the model alone leaves an asset that opens to
   * nothing, which reads as a broken import.
   */
  companions(_fileName: string, _read: TextReader): Promise<readonly string[]> {
    return Promise.resolve([]);
  }
}
