import type { Id } from '../ids';

/*
 * What an asset is.
 *
 * In a file of its own, importing nothing but the ids: a field of a schema
 * names the kind of asset it holds (`{ type: 'asset', kind: 'material' }`), so
 * the schema kernel reads `AssetKind`, and a kind is defined by a schema
 * (`kindDefinition.ts`). Had this file held the definitions too, it and the
 * kernel would import each other.
 */

/**
 * Every asset kind's settings, by the kind's id.
 *
 * Open, as `ComponentTypes` is: a kind adds its line where it is defined — the
 * kernel's in its file under `kinds/` (`declare module '../kind'`), a module's
 * in its core part (`declare module '@three-studio/core'`) — so an asset field
 * names a kind the compiler knows, a typo is an error, and no file lists them.
 */
export interface AssetKinds {}

/** A kind this build defines. */
export type AssetKind = keyof AssetKinds;

/** Any kind's settings, told apart by the `kind` each carries, as a component by its `type`. */
export type AssetSettings = AssetKinds[AssetKind];

/** A kind read from a file: one this build defines, or one it keeps as found (`isAssetKindId`). */
export type AssetKindId = AssetKind | Id<'assetKind'>;
