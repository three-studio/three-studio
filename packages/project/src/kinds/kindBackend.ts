import type { AssetEntry, AssetKind, AssetKindId, AssetSettings, CoreRegistries, Registry } from '@three-studio/core';
import { AssetError } from '../assets/assetFiles';
import type { ImageSize } from '../images/textureProcessing';

/*
 * What an asset kind adds where projects are opened.
 *
 * Its definition, in core, says what is true of it wherever it is read. What
 * only a file's bytes say, the copy that file is loaded through, and the one
 * file its assets ship as, take Node and a library per format, so they are a
 * part of their own, registered by the backend's activation. The scan, the
 * copies and the build used to hold them in switches on the kind, which a
 * module's kind had no way into.
 *
 * In a file that names neither a project nor a handler: `ProjectHost` gives a
 * project these registries, and the backend's extend them with the channels,
 * whose handlers work with a project. Had a project named the backend's, the
 * types would import each other in a ring.
 */

/** What a project is opened with: core's registries, and the kinds' parts here. */
export interface ProjectRegistries extends CoreRegistries {
  /** By the kind each is of. A kind with none keeps the settings its importer gave, and is loaded and shipped as its files are. */
  readonly assetKindBackends: Registry<AssetKindId, AssetKindBackend>;
}

/**
 * What the open project asks of a kind beyond its definition.
 *
 * Given files and settings, never the project nor the app: a part runs the same
 * under a command line, writes nothing but what its own compiler reads, and
 * cannot wait on the queue it is called from. The project names, writes and
 * remembers.
 *
 * What `settle` or `copy` throws is said in the log, and takes nothing with it:
 * the settings stay as they were, the source is what is loaded. What `bundle`
 * throws refuses the export or the launch, in its own words: a `BundleRefused`
 * for what the author has to mend.
 */
export interface AssetKindBackend {
  readonly id: AssetKind;
  /**
   * The settings with what only the file's bytes say. Asked where a sidecar is
   * about to be written beside the file, and nowhere else: when it is adopted,
   * when it is staged for an import, and when it is found changed on disk.
   */
  settle?(file: string, settings: AssetSettings): Promise<AssetSettings>;
  /** The copy its assets are loaded through. */
  readonly copy?: {
    /**
     * Which copy these settings ask for, as the part of its name that says so;
     * `null` to load the source. Cheap: asked whenever an asset is read.
     *
     * Spelled out rather than hashed, so a cache folder can be read by eye: the
     * question "why is this file here twice" is answered by looking at it.
     */
    variant(source: CopySource, settings: AssetSettings): Promise<string | null>;
    /**
     * That copy's bytes; `null` when the source is already as good. Asked out
     * of the project's queue, so it may take the seconds it needs.
     */
    make(file: string, settings: AssetSettings): Promise<Uint8Array | null>;
  };
  /**
   * The one file its assets ship as, in place of theirs; `null` when there is
   * nothing to ship. Handed every asset of the kind, those no scene names
   * included: none of them for a build that names none. In the order of their
   * paths: a project lists a file made in its session after every other, and
   * the next opening lists it by its name. Asked before anything is written.
   *
   * @param purpose `play` for a device, on the author's own machine; `export`
   *   for a build that strangers download.
   */
  bundle?(projectPath: string, assets: readonly AssetEntry[], purpose: 'play' | 'export'): Promise<KindBundle | null>;
}

/** The file a kind's assets ship as. */
export interface KindBundle {
  /** Its name, no other kind's: served as it is by a launch, named by its content in an export. */
  readonly fileName: string;
  readonly text: string;
  /** What its author should know of it, each with its place: in the report of an export, and in a check's. */
  readonly warnings?: readonly string[];
}

/** A kind's one file that cannot be made of the files there are: it refuses the export, the launch or the check. */
export class BundleRefused extends AssetError {
  /** `faults` is everything wrong with them, each with its place, which a check says one by one. */
  constructor(
    title: string,
    readonly faults: readonly string[],
  ) {
    super([`${title}:`, ...faults].join('\n'));
  }
}

/** The file a copy would be made of, and what is cheap to know of it. */
export interface CopySource {
  readonly file: string;
  readonly sizeBytes: number;
  /** As its header says, read once per version of the file; `null` for a file that is no image. */
  imageSize(): Promise<ImageSize | null>;
}
