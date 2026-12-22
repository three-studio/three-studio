import { assertDefined } from '../assert';
import { checked, checks, decodeJson, recordDecoder, type DecodePath, type Decoded, type Diagnostic } from '../decoded';
import { idMapOf, isAssetId, type AssetId } from '../ids';
import { stableJson } from '../json';
import type { CoreRegistries } from '../registries';
import type { AssetKind, AssetSettings } from './kind';
import type { AssetKindDefinition } from './kindDefinition';
import type { LibraryFormat } from './library';

/*
 * The library kinds' documents, read from their files, written to them, and held
 * by kind.
 *
 * Apart from `library.ts`, which says how a kind files its documents: the
 * registries name every kind and a kind names its format, so that file cannot
 * name the registries back.
 */

/** A kind's handle, as the registries hold it, with its documents' type. */
export type LibraryKind<D> = AssetKindDefinition<AssetSettings, D, CoreRegistries>;

/** A kind's format, for a caller that has a document of that kind or a file of its. */
function formatOf<D>(kind: LibraryKind<D>): LibraryFormat<D, CoreRegistries> {
  return assertDefined(kind.library, `the "${kind.id}" kind's library`);
}

/** A document's file, read by its kind: text that is no JSON, or that the kind's format refuses, refused with why. */
export function readDocument<D>(registries: CoreRegistries, kind: LibraryKind<D>, text: string, assetId: AssetId): Decoded<D> {
  const parsed = decodeJson(text);
  return parsed.ok ? formatOf(kind).decode(registries, parsed.value, assetId) : parsed;
}

/** A document as its file's text, stable: an unchanged document writes the same bytes. */
export function writeDocument<D>(registries: CoreRegistries, kind: LibraryKind<D>, document: D): string {
  return stableJson(formatOf(kind).encode(registries, document));
}

/** One kind's documents, by asset id, with the format that read them: what tells whose they are. */
export interface HeldDocuments<D = unknown> {
  readonly format: LibraryFormat<unknown, CoreRegistries>;
  readonly documents: ReadonlyMap<AssetId, D>;
}

/** Documents by kind, a module's kinds with the kernel's. Read by a kind's handle, which gives its own back typed. */
export type Libraries = ReadonlyMap<AssetKind, HeldDocuments>;

/**
 * Whether `held` was read by `format`, so that its documents are `format`'s:
 * the registries hold one definition of a kind, and its handle's format is the
 * one its documents were read by. What types them, with no assertion.
 */
function readBy<D, H extends HeldDocuments>(
  held: H,
  format: LibraryFormat<D, CoreRegistries> | undefined,
): held is H & HeldDocuments<D> {
  return held.format === format;
}

/** What `libraries` holds for `kind`, whatever it keeps beside the documents; `undefined` for a kind with none. */
export function heldFor<D, H extends HeldDocuments>(
  libraries: ReadonlyMap<AssetKind, H>,
  kind: LibraryKind<D>,
): (H & HeldDocuments<D>) | undefined {
  const held = libraries.get(kind.id);
  return held !== undefined && readBy(held, kind.library) ? held : undefined;
}

const NO_DOCUMENTS: ReadonlyMap<AssetId, never> = new Map<AssetId, never>();

/** `kind`'s documents, typed by its handle; empty for a kind with none. */
export function documentsOf<D>(libraries: Libraries, kind: LibraryKind<D>): ReadonlyMap<AssetId, D> {
  return heldFor(libraries, kind)?.documents ?? NO_DOCUMENTS;
}

/**
 * Documents as text, by kind, then by asset id; a kind with none is left out.
 * What crosses between a window and the main process: a document may hold a Map,
 * which Electron's table of what its context bridge carries does not list.
 */
export type LibraryTexts = Readonly<Record<string, Readonly<Record<string, string>>>>;

export const decodeLibraryTexts = recordDecoder(checks.string, recordDecoder(checks.assetId, checked(checks.string)));

/** Documents as the JSON of their files, by kind, then by asset id: what a build's manifest holds. */
export type LibraryValues = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/**
 * Documents as the JSON of their files, a Map in one standing for an object:
 * `jsonOf` writes it, and `decodeLibraries` reads back what it wrote. A kind
 * with no document is left out.
 */
export function encodeLibraries(registries: CoreRegistries, libraries: Libraries): LibraryValues {
  return Object.fromEntries(
    [...libraries]
      .filter(([, { documents }]) => documents.size > 0)
      .map(([kind, { format, documents }]) => [
        kind,
        Object.fromEntries([...documents].map(([id, document]) => [id, format.encode(registries, document)])),
      ]),
  );
}

/**
 * Documents read each by its kind, every fault of every one at its place:
 * `libraries.material.<id>.material.roughness`. A kind these registries do not
 * hold is passed by: its module is not here to read it, nor to draw it.
 */
export function decodeLibraries(registries: CoreRegistries, values: LibraryValues, path: DecodePath = []): Decoded<Libraries> {
  const libraries = new Map<AssetKind, HeldDocuments>();
  const diagnostics: Diagnostic[] = [];
  for (const { id: kind, library: format } of registries.assetKinds.values()) {
    const ofKind = values[kind];
    if (format === undefined || ofKind === undefined) continue;
    const documents = new Map<AssetId, unknown>();
    for (const [id, value] of idMapOf(ofKind, isAssetId)) {
      const decoded = format.decode(registries, value, id);
      if (decoded.ok) documents.set(id, decoded.value);
      else diagnostics.push(...decoded.diagnostics.map((fault) => ({ ...fault, path: [...path, kind, id, ...fault.path] })));
    }
    libraries.set(kind, { format, documents });
  }
  return diagnostics.length === 0 ? { ok: true, value: libraries } : { ok: false, diagnostics };
}
