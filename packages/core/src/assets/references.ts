import { componentAssets, componentCandidates, componentEntities } from '../components';
import { environmentAssets } from '../scene/environment';
import { isAssetId, type AssetId, type EntityId } from '../ids';
import type { CoreRegistries } from '../registries';
import { componentsOfType, type ComponentHost } from '../scene/components';
import type { ComponentDoc, ComponentType, ComponentTypeId, SceneDoc } from '../scene/schema';
import type { AssetKind } from './kind';
import type { HeldDocuments, Libraries } from './libraries';

/**
 * Who uses an asset.
 *
 * The inverse of what the exporter collects, and it has to walk the same
 * places or the two disagree — one saying a texture ships, the other saying
 * nothing references it. It lives in core for that reason: the exporter runs
 * in the main process and this runs in the renderer, and a second walk written
 * for the second caller is how they drift.
 */
export interface AssetUsage {
  /** Entities in the scene, by id. */
  entities: EntityId[];
  /** Documents that name it, each with its kind: a material's texture, what a prefab holds. */
  documents: { readonly kind: AssetKind; readonly assetId: AssetId }[];
  /**
   * The scene's own environment names it, as the background or as the light
   * that comes off it. Not a list: there is one environment, and it is not
   * addressable by id the way an entity or a material is.
   */
  environment: boolean;
}

export function isUsed(usage: AssetUsage): boolean {
  return usage.entities.length > 0 || usage.documents.length > 0 || usage.environment;
}

export function totalUses(usage: AssetUsage): number {
  return usage.entities.length + usage.documents.length + (usage.environment ? 1 : 0);
}

/**
 * What a library's document names: its own asset fields, then what each
 * component it holds names, read by `ofComponent`.
 *
 * The format says both, so that a module's documents are followed as a material
 * and a prefab are. Who uses an asset and what a scene needs both read this: a
 * document followed by one and not the other is either a texture that does not
 * arrive or a delete that claims nothing uses it.
 */
function* documentNames(
  { format }: HeldDocuments,
  document: unknown,
  ofComponent: (component: ComponentDoc) => Iterable<AssetId | null>,
): Generator<AssetId | null> {
  yield* format.assets?.(document) ?? [];
  for (const component of format.components?.(document) ?? []) yield* ofComponent(component);
}

/**
 * Finds everything that would break if this asset went away.
 *
 * Only the scene that is open: the others are files on disk this process has
 * not read, so a "nothing uses it" answer is about here and now. Saying that
 * plainly is better than a scan that pretends to be exhaustive — and the
 * alternative, reading every scene on every delete, is a round trip per file.
 */
export function findAssetUsage(
  registries: CoreRegistries,
  assetId: AssetId,
  scene: SceneDoc,
  libraries: Libraries,
): AssetUsage {
  const usage: AssetUsage = { entities: [], documents: [], environment: false };

  const named = new Set<EntityId>();
  for (const [entityId, component] of eachComponent(scene)) {
    if (componentAssets(registries, component).includes(assetId)) named.add(entityId);
  }
  usage.entities.push(...named);

  usage.environment = environmentAssets(scene.environment).includes(assetId);

  for (const [kind, held] of libraries) {
    for (const [id, document] of held.documents) {
      for (const name of documentNames(held, document, (component) => componentAssets(registries, component))) {
        if (name !== assetId) continue;
        usage.documents.push({ kind, assetId: id });
        break;
      }
    }
  }

  return usage;
}

/**
 * Every component in a scene or a prefab, with the entity carrying it.
 *
 * Over the component tables rather than the entity table: an entity with no
 * components is not visited at all, and the walk is the same shape for a scene
 * and a prefab — which is what these two functions have to guarantee, since one
 * says an asset ships and the other says nothing references it.
 */
export function* eachComponent(host: ComponentHost): Generator<[EntityId, ComponentDoc]> {
  for (const table of host.components.values()) {
    for (const [entityId, held] of table) {
      for (const component of held.values()) yield [entityId, component];
    }
  }
}

/**
 * The component types a scene or a prefab holds that this editor has no
 * definition for — a plugin's, or a newer editor's.
 *
 * Kept exactly as found, so a save loses nothing of them; but nothing here can
 * say which assets one names, and the walks above never visit them. An export
 * cannot ship what they need, and says so rather than shipping a scene that
 * works in the editor that has the plugin and nowhere else.
 *
 * A type whose every component went with its entity is no longer held, though
 * its emptied table stays.
 */
export function unknownComponentTypes(host: Required<ComponentHost>): string[] {
  return [...host.unknownComponents]
    .filter(([, { components }]) => components.size > 0)
    .map(([type]) => type)
    .sort();
}

/** An id a document names that nothing in the project answers to. */
export interface BrokenReference {
  /** The entity whose component names it; `null` for the scene's environment. */
  entityId: EntityId | null;
  assetId: AssetId;
}

/**
 * Every asset a scene names that is not in the project.
 *
 * The third direction over the walk `findAssetUsage` and `collectSceneAssets`
 * already share, and it has to be the same walk for the same reason they do: a
 * slot one of them reads and this one does not is a reference that breaks in
 * silence.
 *
 * **This is an ordinary state, not a fault.** Deleting an asset that something
 * uses is allowed — the dialog says how many things will keep the reference —
 * and a scene saved before the delete keeps it too. What is not allowed is for
 * the author to have no way of seeing it: an entity that draws nothing looks
 * exactly like an entity that is not there.
 *
 * `known` is every id the project holds, materials and prefabs included, since
 * those are assets like any other. Give it the **expanded** scene to reach what
 * prefab instances place — those entities carry `owner/local` ids, which is
 * what the hierarchy shows and therefore what it can mark.
 */
export function findBrokenReferences(
  registries: CoreRegistries,
  scene: SceneDoc,
  known: ReadonlySet<AssetId>,
): BrokenReference[] {
  const broken: BrokenReference[] = [];
  const seen = new Set<string>();

  const note = (entityId: EntityId | null, assetId: AssetId | null): void => {
    // `null` is a slot the author has not filled, which is not the same thing
    // as one pointing at something gone: an empty Texture field is how a
    // material says it has no normal map.
    if (assetId === null || known.has(assetId)) return;

    // One entity can name the same missing id from several slots — a material
    // reusing one texture — and that is one broken reference, not four.
    const key = `${entityId ?? ''}\u0000${assetId}`;
    if (seen.has(key)) return;
    seen.add(key);
    broken.push({ entityId, assetId });
  };

  for (const [entityId, component] of eachComponent(scene)) {
    for (const assetId of componentAssets(registries, component)) note(entityId, assetId);
  }

  // Not a component, so the walk cannot reach it — the same blind spot that
  // once shipped a build with no sky.
  for (const assetId of environmentAssets(scene.environment)) note(null, assetId);

  return broken;
}

/** What one entity names that answers to nothing; see `brokenReferencesOf`. */
export interface EntityBrokenReferences {
  /** The assets the project does not hold, once each, in the order its components name them. */
  readonly assets: readonly AssetId[];
  /** The type of each of its components that names an entity the scene does not have: a joint whose Connected Body was deleted. */
  readonly entitiesNamedBy: readonly ComponentType[];
}

/** What nearly every entity answers: shared, so that asking a whole list of rows allocates nothing for them. */
const NOTHING_BROKEN: EntityBrokenReferences = { assets: [], entitiesNamedBy: [] };

/**
 * What one entity names that answers to nothing: the assets the project lacks,
 * and the components naming an entity the scene does not have.
 *
 * Per entity, not per scene, because the Hierarchy asks it for the rows on
 * screen alone: a walk of the whole scene ran at every component edit to mark
 * fifty rows out of ten thousand. Over the same readers as `findBrokenReferences`
 * (`componentAssets`, `componentEntities`), so the rows and the load report
 * cannot disagree about what is broken. The cost is the entity's: a lookup per
 * component table, one per reference.
 *
 * `holds` says whether the project has an asset, materials and prefabs
 * included. Give it the expanded scene to reach what prefab instances place.
 */
export function brokenReferencesOf(
  registries: CoreRegistries,
  scene: SceneDoc,
  entityId: EntityId,
  holds: (assetId: AssetId) => boolean,
): EntityBrokenReferences {
  let assets: AssetId[] | null = null;
  let entitiesNamedBy: ComponentType[] | null = null;
  for (const table of scene.components.values()) {
    const held = table.get(entityId);
    if (held === undefined) continue;
    for (const component of held.values()) {
      // `null` is a slot nobody filled, not one pointing at something gone.
      for (const assetId of componentAssets(registries, component)) {
        if (assetId === null || holds(assetId) || assets?.includes(assetId)) continue;
        (assets ??= []).push(assetId);
      }
      const gone = componentEntities(registries, component).some((id) => id !== null && !scene.entities.has(id));
      if (gone) (entitiesNamedBy ??= []).push(component.type);
    }
  }
  if (assets === null && entitiesNamedBy === null) return NOTHING_BROKEN;
  return { assets: assets ?? [], entitiesNamedBy: entitiesNamedBy ?? [] };
}

/**
 * Every asset a scene needs before it can be shown.
 *
 * The other direction from `findAssetUsage`, off the same walk. This is what a
 * loading bar counts: the document itself is a few kilobytes of JSON, and the
 * wait is entirely these.
 *
 * Follows each document a scene names into what it names in turn, whatever its
 * kind: a prefab's instance names one id and arrives with a model and four
 * textures behind it, and a linked material's textures are named by nothing else.
 */
export function collectSceneAssets(
  registries: CoreRegistries,
  scene: SceneDoc,
  libraries: Libraries,
  /**
   * Every asset id the project holds. Given, the strings a component may hold
   * an asset in — a script's properties — count where one of these answers to
   * them; see `ComponentDefinition.candidates`. Left out, as a loading bar
   * does, only the slots that say they hold an asset are read.
   */
  knownAssets?: ReadonlySet<AssetId>,
): AssetId[] {
  return [...reach(registries, scene, libraries, knownAssets).assets];
}

/**
 * The type of every component a scene may come to hold: its own, and those of
 * the documents it names — a prefab it places, or one a script's property
 * names, which its game can place. What a world has to have started before the
 * scene is shown.
 *
 * `knownAssets` as `collectSceneAssets` reads it: a script's property names a
 * prefab where one of these answers to it.
 */
export function componentTypesIn(
  registries: CoreRegistries,
  scene: SceneDoc,
  libraries: Libraries,
  knownAssets: ReadonlySet<AssetId>,
): ReadonlySet<ComponentTypeId> {
  return reach(registries, scene, libraries, knownAssets).types;
}

/** The walk of the two above: every asset a scene names and every component type it holds, the documents it names followed. */
function reach(
  registries: CoreRegistries,
  scene: SceneDoc,
  libraries: Libraries,
  knownAssets: ReadonlySet<AssetId> | undefined,
): { readonly assets: ReadonlySet<AssetId>; readonly types: ReadonlySet<ComponentTypeId> } {
  const assets = new Set<AssetId>();
  const types = new Set<ComponentTypeId>();

  const namesOf = (component: ComponentDoc): readonly (AssetId | null)[] => {
    types.add(component.type);
    const names = componentAssets(registries, component);
    if (knownAssets === undefined) return names;
    // A candidate is any string a script holds, so it is checked as the id it
    // would have to be before the project is asked whether it answers to it.
    const candidates = componentCandidates(registries, component).flatMap((text) =>
      isAssetId(text) && knownAssets.has(text) ? [text] : [],
    );
    return [...names, ...candidates];
  };

  // Each document is followed once, the first time it is named: a prefab that
  // places itself would otherwise be followed forever.
  const add = (names: Iterable<AssetId | null>): void => {
    for (const id of names) {
      if (id === null || assets.has(id)) continue;
      assets.add(id);
      for (const held of libraries.values()) {
        const document = held.documents.get(id);
        if (document !== undefined) add(documentNames(held, document, namesOf));
      }
    }
  };

  for (const [, component] of eachComponent(scene)) add(namesOf(component));

  // The environment is not a component, so the walk above cannot reach it. It is
  // also the heaviest single file a scene names — an equirectangular HDR is
  // megabytes where a prop is kilobytes — which makes it the one asset a loading
  // bar most needs to be counting, and the one an export most obviously misses.
  add(environmentAssets(scene.environment));

  return { assets, types };
}

/**
 * The entities placing a given prefab.
 *
 * Separate from `findAssetUsage` because it answers a different question — not
 * "can I delete this" but "how many objects does editing this touch", which is
 * what makes an Apply safe to press.
 */
export function findPrefabInstances(assetId: AssetId | null, scene: SceneDoc): EntityId[] {
  return [...componentsOfType(scene, 'prefabInstance')]
    .filter(([, held]) =>
      [...held.values()].some((component) => component.type === 'prefabInstance' && component.assetId === assetId),
    )
    .map(([entityId]) => entityId);
}
