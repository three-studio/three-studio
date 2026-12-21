import { isRecord } from '../conform';
import { checks, decodeJson, RecordReader, versionRefusal, type Decoded } from '../decoded';
import { planFields, type Infer, type Schema } from '../fieldSchema';
import type { AssetId } from '../ids';
import { stableJson } from '../json';

/*
 * The documents of a library kind — a material, a physics material, a prefab:
 * files the editor writes as well as reads, each one asset.
 *
 * Each kind used to be read, created and saved by functions of its own on
 * both sides of the bridge, nine channels for three kinds, and each read
 * filled what a file lacked and skipped in silence one of another version. A
 * library kind now says how its documents are filed, once, and the main, the
 * window and the build read and write them through it; a document that does
 * not decode is refused with why, as a scene is.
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
  /** A file's text read as a document: another version, or what this build cannot read, refused with why. */
  read(registries: R, text: string, assetId: AssetId): Decoded<D>;
  /** A document as its file's text, stable: an unchanged document writes the same bytes. */
  write(registries: R, document: D): string;
  /** Set when a document is a schema's value, which a component's object may be filled by (`linkedBy`). */
  readonly values?: Schema;
}

/**
 * A library whose documents are a schema's values, filed `{ version, material }`
 * — the key every material and physics material file was written under — and
 * read strictly: another version refused before anything else, a field missing
 * or unknown refused at its path, nothing filled.
 */
export function valueLibrary<const S extends Schema>(spec: {
  readonly suffix: string;
  readonly version: number;
  readonly values: S;
}): LibraryFormat<Infer<S>> {
  const plan = planFields(spec.values);
  return {
    suffix: spec.suffix,
    values: spec.values,
    read: (_registries, text) => {
      const parsed = decodeJson(text);
      if (!parsed.ok) return parsed;
      // Another version first, in one line: a file of format 2 refused field by field would read as damage.
      if (isRecord(parsed.value) && parsed.value['version'] !== spec.version) {
        return versionRefusal(parsed.value['version'], spec.version);
      }
      const file = new RecordReader(parsed.value);
      file.read('version', checks.number);
      const values = file.decode('material', plan.decode);
      return values === undefined ? file.refused() : file.done(values);
    },
    write: (_registries, document) => stableJson({ version: spec.version, material: document }),
  };
}
