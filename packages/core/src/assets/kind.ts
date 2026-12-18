/**
 * What an asset is.
 *
 * In a file of its own, below `schema.ts`, which reads the scene's types for the
 * files it describes: a field of a schema names the kind of asset it holds, the
 * component types are written in schemas, and the scene imports the component
 * types — so the kind imported from `schema.ts` would close a cycle the
 * architecture test counts.
 */
export const ASSET_KINDS = ['model', 'texture', 'material', 'physicsMaterial', 'prefab', 'shader', 'audio', 'script'] as const;

/** One of `ASSET_KINDS`: a list as well as a type, since a kind crosses to a window and is checked there. */
export type AssetKind = (typeof ASSET_KINDS)[number];
