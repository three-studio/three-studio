import { isRecord } from '../conform';
import { checks, RecordReader, versionRefusal, type Decoded } from '../decoded';
import { planFields, type Infer, type Schema } from '../fieldSchema';
import type { AssetId } from '../ids';
import type { ComponentDoc } from '../scene/schema';

/*
 * The documents of a library kind — a material, a physics material, a prefab:
 * files the editor writes as well as reads, each one asset.
 *
 * Each kind used to be read, created and saved by functions of its own on
 * both sides of the bridge, nine channels for three kinds, and each read
 * filled what a file lacked and skipped in silence one of another version. A
 * library kind now says how its documents are filed, once, and the main, the
 * window, the build and the player read and write them through it; a document
 * that does not decode is refused with why, as a scene is.
 *
 * On a file's JSON rather than its text, which two functions alone meet
 * (`readDocument` and `writeDocument`, in `libraries.ts`): a build's manifest
 * holds documents too, parsed with the rest of it.
 */

/**
 * How a library kind's documents are filed.
 *
 * `R` is the registries a document is read with — a prefab's component types.
 * A parameter rather than `CoreRegistries` named here: the registries' file
 * names the kind's definition, which names this, and a type naming the
 * registries back would close a cycle. `registries.ts` supplies its own.
 */
export interface LibraryFormat<D, R = unknown> {
  /** What a document's file name ends with: only those files of the kind are its documents (a TSL material is not). */
  readonly suffix: string;
  /** A file's JSON read as a document: another version, or what this build cannot read, refused with why. */
  decode(registries: R, value: unknown, assetId: AssetId): Decoded<D>;
  /** A document as its file's JSON, a Map standing for an object, as `jsonOf` and `stableJson` write one. */
  encode(registries: R, document: D): unknown;
  /** Set when a document is a schema's value, which a component's object may be filled by (`linkedBy`). */
  readonly values?: Schema;
  /** The assets a document names, one per asset field. Left out, it names none of its own. */
  assets?(document: D): readonly (AssetId | null)[];
  /** The components a document holds, whose own assets are followed: a prefab's. */
  components?(document: D): Iterable<ComponentDoc>;
}

/**
 * A library whose documents are a schema's values, filed `{ version, <key> }`
 * and read strictly: another version refused before anything else, a field
 * missing or unknown refused at its path, nothing filled.
 */
export function valueLibrary<const S extends Schema>(spec: {
  readonly suffix: string;
  readonly version: number;
  /** What a file holds its values under. Part of the format, like the version. */
  readonly key: string;
  readonly values: S;
}): LibraryFormat<Infer<S>> {
  const plan = planFields(spec.values);
  return {
    suffix: spec.suffix,
    values: spec.values,
    decode: (_registries, value) => {
      // Another version first, in one line: a file of format 2 refused field by field would read as damage.
      if (isRecord(value) && value['version'] !== spec.version) return versionRefusal(value['version'], spec.version);
      const file = new RecordReader(value);
      file.read('version', checks.number);
      const values = file.decode(spec.key, plan.decode);
      return values === undefined ? file.refused() : file.done(values);
    },
    encode: (_registries, document) => ({ version: spec.version, [spec.key]: document }),
    assets: plan.assets,
  };
}
