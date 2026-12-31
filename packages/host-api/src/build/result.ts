import { checked, checks, listDecoder, listOf, RecordReader, recordDecoder, type DecodePath, type Decoded } from '@three-studio/core';

/* What an export tells the window that asked for it: how it goes, then what it wrote. */

export interface ExportProgress {
  /** `0..1`. */
  fraction: number;
  step: string;
}

/**
 * What a build weighs, in bytes, and where the weight is.
 *
 * The first thing an author looks at after an export, and the one thing the
 * result could not answer: it counted scenes and assets, and never counted
 * bytes.
 *
 * Every file the export wrote falls in exactly one row, so the parts sum to
 * `total`. That is what makes a breakdown worth reading — a set of numbers that
 * nearly add up sends the reader looking for the rest.
 */
export interface BuildSize {
  /**
   * Every byte the export wrote, minus the list of what it wrote: that one is
   * written last and cannot appear in its own list. See `files.json`.
   */
  total: number;
  /**
   * The page, the engine bundle and the build's own manifest, the materials
   * and the prefabs in it — what a build carries whatever is in it.
   *
   * Also where anything the rows below do not claim lands, so the parts always
   * sum to the total rather than nearly summing to it.
   */
  player: number;
  scenes: number;
  /**
   * What shipped out of `assets/` as files, by the kind's id — every registered
   * kind, a module's included, so a kind added arrives here with nothing to
   * edit. The compiled scripts are their kind's; a document is in the manifest,
   * which is the player's row. A record, the JSON form: the report reads it by
   * each registered kind.
   */
  assets: Readonly<Record<string, number>>;
}

export interface ExportResult {
  /** The profile it was made from: the active one, as the file said when it began. */
  profile: { id: string; name: string };
  outputDir: string;
  sceneCount: number;
  /** Every asset in the build, whichever way it ships: a file, a document of the manifest, part of its kind's bundle. */
  assetCount: number;
  size: BuildSize;
  /** The modules of the player it carries, in the order a game activates them. */
  modules: ShippedModule[];
  /** Non-fatal: assets a scene references that are no longer in the project. */
  warnings: string[];
}

/** A module of the player that a build carries. */
export interface ShippedModule {
  id: string;
  /** What asked for it, in words: `a scene or a prefab holds a collider`. */
  because: string;
}

/** A phase of an export, as the window's progress bar reads it. */
export function decodeExportProgress(value: unknown, path: DecodePath = []): Decoded<ExportProgress> {
  const progress = new RecordReader(value, path);
  return progress.done({
    fraction: progress.read('fraction', checks.number),
    step: progress.read('step', checks.string),
  });
}

function readBuildSize(size: RecordReader): BuildSize {
  return {
    total: size.read('total', checks.number),
    player: size.read('player', checks.number),
    scenes: size.read('scenes', checks.number),
    assets: size.decode('assets', recordDecoder(checks.string, checked(checks.number))) ?? {},
  };
}

const decodeShippedModules = listDecoder((value, path): Decoded<ShippedModule> => {
  const module = new RecordReader(value, path);
  return module.done({ id: module.read('id', checks.string), because: module.read('because', checks.string) });
});

/** What an export wrote, and what it weighs. */
export function decodeExportResult(value: unknown, path: DecodePath = []): Decoded<ExportResult> {
  const result = new RecordReader(value, path);
  const profile = result.record('profile');
  return result.done({
    profile: { id: profile.read('id', checks.string), name: profile.read('name', checks.string) },
    outputDir: result.read('outputDir', checks.string),
    sceneCount: result.read('sceneCount', checks.number),
    assetCount: result.read('assetCount', checks.number),
    size: readBuildSize(result.record('size')),
    modules: result.decode('modules', decodeShippedModules) ?? [],
    warnings: result.read('warnings', listOf(checks.string)),
  });
}
