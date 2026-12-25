import { PREFAB_FORMAT_VERSION, PREFAB_ID_SEPARATOR } from '../constants';
import { isRecord } from '../conform';
import { checks, RecordReader, versionRefusal, type Decoded } from '../decoded';
import { createAssetId, isEntityId, type AssetId, type ComponentId, type EntityId } from '../ids';
import type { CoreRegistries } from '../registries';
import {
  componentsOf,
  componentsOfType,
  entitiesWith,
  findComponent,
  putComponent,
  renameEntityReferences,
  setComponentsOf,
  tableIn,
  type ComponentHost,
} from './components';
import { createPrefabInstance } from '../components/prefabInstance/defaults';
import { createEmptyScene } from './defaults';
import { createEntity } from './entity';
import { insertEntity } from './graph';
import { collectDescendants } from './query';
import { componentsJsonOf, readHeld, repairHierarchy } from './serialization';
import type {
  ComponentDoc,
  ComponentTables,
  EntityDoc,
  PrefabInstanceComponent,
  PrefabOverride,
  SceneDoc,
  Transform,
  UnknownComponentTables,
} from './schema';

/**
 * A prefab asset: a sub-tree of entities, stored once and instanced many times.
 *
 * It reuses `EntityDoc` rather than inventing a shape of its own, which is the
 * whole reason this is cheap — one schema, one binder, one serialiser, one
 * reader. Godot goes further and makes a prefab just another scene; we stop
 * short of that only because our scenes carry an environment block a prefab has
 * no use for.
 */
export interface PrefabDoc {
  version: number;
  /**
   * The prefab's asset id: what an instance's `assetId` names, and what its
   * sidecar holds. A prefab is an asset, so it has the one id and not two.
   */
  id: AssetId;
  name: string;
  /** Ids are local to the prefab, and stay stable so overrides keep pointing. */
  entities: Map<EntityId, EntityDoc>;
  /** The same block a scene carries — see `ComponentTables`. */
  components: ComponentTables;
  /** And what a scene carries beside it — see `UnknownComponentTables`. */
  unknownComponents: UnknownComponentTables;
  root: EntityId;
}

/**
 * A prefab of these entities, under a new asset id.
 *
 * `held` is what they carry, lifted from the scene they came from; left out,
 * they carry nothing yet.
 */
export function createPrefabDoc(
  name: string,
  entities: EntityDoc[],
  root: EntityId,
  held: Required<ComponentHost> = { components: new Map(), unknownComponents: new Map() },
): PrefabDoc {
  return {
    version: PREFAB_FORMAT_VERSION,
    id: createAssetId(),
    name,
    entities: new Map(entities.map((entity) => [entity.id, entity])),
    components: held.components,
    unknownComponents: held.unknownComponents,
    root,
  };
}

/**
 * The components of a chosen set of entities, and nothing else.
 *
 * Lifting a sub-tree out of a scene — or writing one back — has to carry the
 * components of exactly those entities. Taking the whole block would put every
 * other entity's components in the prefab; taking none loses them.
 *
 * Those of the types this build does not define go with them, as found: a
 * prefab made in an editor that lacks a module must still hold what the module
 * will draw.
 */
function componentsFor(host: Required<ComponentHost>, ids: readonly EntityId[]): Required<ComponentHost> {
  const wanted = new Set(ids);
  const lifted = <Held>(from: Map<EntityId, Map<ComponentId, Held>>): Map<EntityId, Map<ComponentId, Held>> => {
    const into = new Map<EntityId, Map<ComponentId, Held>>();
    for (const [entityId, held] of from) {
      if (wanted.has(entityId)) into.set(entityId, structuredClone(held));
    }
    return into;
  };

  const components: ComponentTables = new Map();
  for (const [type, table] of host.components) components.set(type, lifted(table));
  const unknownComponents: UnknownComponentTables = new Map();
  for (const [type, { version, components: table }] of host.unknownComponents) {
    unknownComponents.set(type, { version, components: lifted(table) });
  }
  return { components, unknownComponents };
}

/**
 * Lifts entities out of a scene into a prefab.
 *
 * The root's own transform is reset: a prefab describes a shape, not a place.
 * Where an instance sits is the instance's business, and a prefab that
 * remembered where it was first made would drop every copy in the same spot.
 */
export function prefabFromEntities(name: string, scene: SceneDoc, rootId: EntityId): PrefabDoc {
  const ids = [rootId, ...collectDescendants(scene, rootId)];
  const entities = ids
    .map((id) => scene.entities.get(id))
    .filter((entity): entity is EntityDoc => entity !== undefined)
    .map((entity) => structuredClone(entity));

  const root = entities.find((entity) => entity.id === rootId);
  if (!root) throw new Error(`Entity ${rootId} is not in the scene.`);
  root.parent = null;
  root.transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

  return createPrefabDoc(name, entities, rootId, componentsFor(scene, ids));
}

/**
 * A prefab as a scene, so it can be edited with the tools a scene has.
 *
 * Prefab Mode is not a second editor: the hierarchy, the inspector, the gizmo
 * and the binder all take a `SceneDoc`, and handing them one is what makes
 * editing a prefab cost nothing to build. Unity's Prefab Mode is the same
 * trick — an isolated stage holding one object.
 *
 * The scene is given an id of its own, which `createEmptyScene` makes: a
 * prefab's id is an asset's and a scene's is not the same kind of id, so the
 * one cannot stand for the other. Nothing reads it — Play and a device launch
 * name the window's scene, and `sceneToPrefab` keeps the prefab's own id.
 */
export function prefabToScene(prefab: PrefabDoc): SceneDoc {
  return {
    ...createEmptyScene(),
    name: prefab.name,
    entities: structuredClone(prefab.entities),
    components: structuredClone(prefab.components),
    unknownComponents: structuredClone(prefab.unknownComponents),
    rootOrder: [prefab.root],
  };
}

/**
 * The prefab a Prefab Mode session produced.
 *
 * Keeps the asset's id and name: the file is being rewritten, not replaced, and
 * a new id would orphan every instance in every scene that names this one.
 */
export function sceneToPrefab(scene: SceneDoc, original: PrefabDoc): PrefabDoc {
  const root = scene.rootOrder[0] ?? original.root;
  const entities = structuredClone(scene.entities);

  // A prefab has one root; a scene does not. Adding a cube while editing one
  // puts it beside the root rather than under it, and keeping the scene's shape
  // would write an entity into the asset that nothing parents and nothing ever
  // draws. Adopted instead, which is what the hierarchy showed anyway.
  const adopted = scene.rootOrder.slice(1).filter((id) => entities.has(id));
  const rootEntity = entities.get(root);
  if (adopted.length > 0 && rootEntity) {
    for (const id of adopted) {
      const entity = entities.get(id);
      if (entity) entity.parent = root;
    }
    rootEntity.children = [...rootEntity.children, ...adopted];
  }

  return {
    ...original,
    version: PREFAB_FORMAT_VERSION,
    entities,
    ...componentsFor(scene, [...entities.keys()]),
    root,
  };
}

/**
 * A prefab that is a variant of another: one entity, holding an instance of the
 * base, with its own overrides.
 *
 * Unity's Prefab Variant, and it needs nothing the expansion did not already
 * do — a prefab that places another prefab is exactly what a variant is. What
 * makes it a variant rather than an ordinary nesting is that the instance *is*
 * the root: edit the base and every variant follows, override on the variant
 * and only it differs.
 */
export function prefabVariantOf(name: string, baseAssetId: AssetId): PrefabDoc {
  const root = createEntity(name, [createPrefabInstance(baseAssetId)]);
  const prefab = createPrefabDoc(name, [root.entity], root.entity.id);
  setComponentsOf(prefab, root.entity.id, root.components);
  return prefab;
}

/** The prefab a variant is based on, or `null` for an ordinary prefab. */
export function variantBaseOf(prefab: PrefabDoc): AssetId | null {
  const root = prefab.entities.get(prefab.root);
  if (!root) return null;

  // A variant is a single root that is an instance. A prefab that merely
  // *contains* an instance somewhere is a composition, not a variant, and
  // treating the two alike would let "revert to base" wipe a hand-built scene.
  // An instance that names no prefab has no base either.
  const only = prefab.entities.size === 1;
  const instance = prefabInstanceOf(prefab, root.id);
  return only && instance ? instance.assetId : null;
}

/**
 * The id an instance's copy of a prefab entity gets in the expanded scene: an
 * entity id of its own, `owner/local`, composed of two that are not empty.
 */
export function instancedId(instanceId: EntityId, localId: EntityId): EntityId {
  const id = `${instanceId}${PREFAB_ID_SEPARATOR}${localId}`;
  // It holds the separator, so it is never empty and the check cannot fail: it
  // is what narrows the text to an id, where a cast would claim that it is one.
  if (!isEntityId(id)) throw new Error(`No entity id can be made of "${id}".`);
  return id;
}

/** The instance an expanded id belongs to, or `null` for a scene's own entity. */
export function instanceOwnerOf(id: EntityId): EntityId | null {
  const index = id.indexOf(PREFAB_ID_SEPARATOR);
  if (index === -1) return null;
  const owner = id.slice(0, index);
  return isEntityId(owner) ? owner : null;
}

/**
 * Splits an expanded id into the instance that placed it and the id it has
 * inside that prefab. `null` for an entity the document holds itself, and for
 * an id with an empty half: the owner and every id on the path after it name an
 * entity, and an id is never empty.
 *
 * `local` is the whole path from the instance to the entity — `lampRoot` for
 * something the prefab holds directly, `inner/lampRoot` for something a prefab
 * it places holds — and that is exactly the key an override is stored under.
 * `depth` counts the prefabs crossed, for anything that wants to say so.
 */
export function splitInstancedId(
  id: EntityId,
): { owner: EntityId; local: EntityId; depth: number } | null {
  const index = id.indexOf(PREFAB_ID_SEPARATOR);
  if (index === -1) return null;

  const owner = id.slice(0, index);
  const local = id.slice(index + 1);
  const path = local.split(PREFAB_ID_SEPARATOR);
  if (!isEntityId(owner) || !isEntityId(local) || !path.every((segment) => isEntityId(segment))) {
    return null;
  }
  return { owner, local, depth: path.length };
}

/**
 * What `id` is called once the entities of `renamed` have their new ids: the one
 * it was given itself, or its path from the nearest instance that was given one,
 * `host/turret` following `host`. `undefined` where nothing on the way was.
 */
export function renamedId(renamed: ReadonlyMap<EntityId, EntityId>, id: EntityId): EntityId | undefined {
  for (let end = id.length; end > 0; end = id.lastIndexOf(PREFAB_ID_SEPARATOR, end - 1)) {
    const above = id.slice(0, end);
    const to = isEntityId(above) ? renamed.get(above) : undefined;
    if (to === undefined) continue;
    const path = `${to}${id.slice(end)}`;
    return isEntityId(path) ? path : undefined;
  }
  return undefined;
}

/**
 * The instance component an entity carries, if it is a prefab placement.
 *
 * Nine call sites had written this `find` out by hand, each with its own type
 * predicate. Not a factoring nicety: an entity holding *two* instance components
 * expands to the same ids twice and keeps half of each, so "the instance
 * component" being a single well-known lookup is what makes that a bug with one
 * place to fix rather than nine places to remember.
 */
export function prefabInstanceOf(
  host: ComponentHost,
  entityId: EntityId,
): PrefabInstanceComponent | undefined {
  return findComponent(host, entityId, 'prefabInstance');
}

export interface PrefabLibrary {
  get(assetId: AssetId): PrefabDoc | undefined;
}

/**
 * The prefab an instance names, or `undefined` for one that names none (`''`) or
 * one the library does not have: both leave the instance an empty entity.
 */
function prefabNamed(prefabs: PrefabLibrary, assetId: AssetId | null): PrefabDoc | undefined {
  return assetId === null ? undefined : prefabs.get(assetId);
}

/**
 * Produces the scene the runtime actually draws, with every instance replaced
 * by its contents.
 *
 * One expansion point, so the binder, the physics world and the behaviour
 * registry all keep working on a plain `SceneDoc` and know nothing about
 * prefabs. Doing it the other way — teaching each of them to walk into an
 * instance — is three places to forget instead of one.
 *
 * `previous` lets an unchanged instance hand back the entities it produced last
 * time. The binder decides what to rebuild by comparing object identity, so a
 * fresh copy on every keystroke would throw away every geometry and material in
 * the scene.
 *
 * `registries` fill each overridden component through its own type.
 */
export function expandPrefabs(
  registries: CoreRegistries,
  scene: SceneDoc,
  prefabs: PrefabLibrary,
  previous?: ExpandedScene,
): ExpandedScene {
  const instances = findInstances(scene);
  if (instances.length === 0) return { scene, sources: new Map() };

  const entities = new Map(scene.entities);
  // One level deep: what the instances produce is added to the copies, and the
  // scene's tables are left alone. The Maps and the components under each
  // entity stay the very objects the scene holds, because the binder tells what
  // changed by comparing them.
  const components: ComponentTables = new Map();
  for (const [type, table] of scene.components) components.set(type, new Map(table));
  const sources = new Map<EntityId, InstanceSource>();

  const adopt = (produced: Produced): void => {
    for (const entity of produced.entities) entities.set(entity.id, entity);
    mergeTables(components, produced.components);
  };

  for (const { entityId, component } of instances) {
    // Every prefab the expansion will read, not just the one named here: a
    // prefab that places other prefabs changes when any of them does.
    const chain = chainOf(component.assetId, prefabs);
    const reused = previous?.sources.get(entityId);

    // Identity, not equality: immer preserves it for anything untouched, so
    // this is an exact "nothing about this instance changed". The *components*
    // handed back are the same objects too, which is what stops the binder
    // rebuilding everything an instance holds on every keystroke.
    if (reused && reused.component === component && sameChain(reused.chain, chain)) {
      adopt(reused.produced);
      sources.set(entityId, reused);
      continue;
    }

    const prefab = chain[0];
    if (!prefab) {
      // A missing prefab leaves the instance as an empty entity rather than
      // removing it: the reference is still in the document, and deleting what
      // an author placed because an asset is momentarily unreadable is worse
      // than showing nothing there.
      sources.set(entityId, {
        component,
        chain,
        produced: { entities: [], components: new Map() },
      });
      continue;
    }

    const produced = instantiate(registries, entityId, prefab, component, prefabs, [prefab.id]);
    adopt(produced);
    sources.set(entityId, { component, chain, produced });
  }

  return { scene: { ...scene, entities, components }, sources };
}

export interface ExpandedScene {
  scene: SceneDoc;
  /** What each instance produced, so the next expansion can reuse it. */
  sources: Map<EntityId, InstanceSource>;
}

/**
 * One placement of a prefab into a scene that holds its expansion — a running
 * world's (`liveScene`) —, under `parent`, at `transform`: the placement as the
 * editor makes one, named as the prefab, and its contents as `expandPrefabs`
 * produces them for it — the same ids, components and renamed references, a
 * prefab it places expanded too —, listed under it.
 *
 * Answers the placement and every entity placed with it, the placement first;
 * `null`, with nothing written, for a prefab the library lacks or a parent the
 * scene does not hold.
 */
export function placePrefab(
  registries: CoreRegistries,
  scene: SceneDoc,
  prefabs: PrefabLibrary,
  request: { readonly prefab: AssetId; readonly parent: EntityId | null; readonly transform: Transform },
): { readonly root: EntityId; readonly entities: readonly EntityId[] } | null {
  const prefab = prefabs.get(request.prefab);
  if (prefab === undefined) return null;

  const instance = createPrefabInstance(request.prefab);
  const placement = createEntity(prefab.name, [instance]);
  // A copy: the record is the scene's from here on, and the caller's vectors stay its own.
  placement.entity.transform = structuredClone(request.transform);
  if (!insertEntity(scene, placement, request.parent)) return null;

  const produced = instantiate(registries, placement.entity.id, prefab, instance, prefabs, [prefab.id]);
  for (const entity of produced.entities) scene.entities.set(entity.id, entity);
  mergeTables(scene.components, produced.components);
  listContents(scene.entities, produced.entities);
  return { root: placement.entity.id, entities: [placement.entity.id, ...produced.entities.map(({ id }) => id)] };
}

/**
 * Lists under its parent each of `among` that none of `among` lists: the root
 * of an instance's contents, which the expansion links to its placement by
 * `parent` alone, the placement's `children` being the document's, which cannot
 * name what the document never held. A scene that owns its expansion lists
 * them, for the graph's functions, which walk `children`, to reach them.
 *
 * `among` holds every record that may list one of them: a whole scene's, or
 * what one instance produced under a placement just made, which lists nothing
 * yet. A Set of what they list rather than a search of each parent's list, so
 * that a parent of ten thousand children costs ten thousand lookups and not
 * fifty million comparisons.
 */
export function listContents(entities: ReadonlyMap<EntityId, EntityDoc>, among: readonly EntityDoc[]): void {
  const listed = new Set<EntityId>();
  for (const entity of among) for (const child of entity.children) listed.add(child);
  for (const entity of among) {
    if (entity.parent !== null && !listed.has(entity.id)) entities.get(entity.parent)?.children.push(entity.id);
  }
}

/** One instance's contents: the entities, and the components they carry. */
interface Produced {
  entities: EntityDoc[];
  components: ComponentTables;
}

/**
 * What `from` holds, filed into `into`: an entity's entry replaces the one `into`
 * has under the same id, as assigning the keys of an object did.
 */
function mergeTables(into: ComponentTables, from: ComponentTables): void {
  for (const [type, table] of from) {
    const target = tableIn(into, type);
    for (const [entityId, held] of table) target.set(entityId, held);
  }
}

interface InstanceSource {
  component: PrefabInstanceComponent;
  /** Every prefab doc the expansion read, so a change to a nested one is seen. */
  chain: readonly (PrefabDoc | undefined)[];
  produced: Produced;
}

/**
 * The prefabs an instance of `assetId` reads, itself first.
 *
 * Cheap — it looks documents up and never copies anything — which is what lets
 * the reuse check run on every sync.
 */
function chainOf(
  assetId: AssetId | null,
  prefabs: PrefabLibrary,
  seen = new Set<AssetId>(),
): (PrefabDoc | undefined)[] {
  // An instance of nothing reads no prefab, and is placed as one that is missing.
  if (assetId === null) return [undefined];
  if (seen.has(assetId)) return [];
  seen.add(assetId);

  const prefab = prefabNamed(prefabs, assetId);
  const chain: (PrefabDoc | undefined)[] = [prefab];
  if (!prefab) return chain;

  for (const held of componentsOfType(prefab, 'prefabInstance').values()) {
    for (const component of held.values()) {
      if (component.type === 'prefabInstance') chain.push(...chainOf(component.assetId, prefabs, seen));
    }
  }
  return chain;
}

/**
 * Each prefab `scene` places, and each one those place, once however many
 * instances name it. What an expansion does not say of them: it carries none
 * of the components whose type nothing here defines.
 */
export function placedPrefabs(scene: SceneDoc, prefabs: PrefabLibrary): PrefabDoc[] {
  const seen = new Set<AssetId>();
  return findInstances(scene)
    .flatMap(({ component }) => chainOf(component.assetId, prefabs, seen))
    .filter((prefab) => prefab !== undefined);
}

function sameChain(
  a: readonly (PrefabDoc | undefined)[],
  b: readonly (PrefabDoc | undefined)[],
): boolean {
  return a.length === b.length && a.every((prefab, index) => prefab === b[index]);
}

/**
 * Every placement in the scene.
 *
 * A table lookup rather than a walk of the entity table, which is what this
 * used to be — and the walk ran on every expansion, so on every keystroke.
 */
function findInstances(
  scene: SceneDoc,
): { entityId: EntityId; component: PrefabInstanceComponent }[] {
  const found: { entityId: EntityId; component: PrefabInstanceComponent }[] = [];
  for (const entityId of entitiesWith(scene, 'prefabInstance')) {
    // One per entity: a second would produce the same ids as the first and
    // silently overwrite half of it.
    const component = findComponent(scene, entityId, 'prefabInstance');
    if (component && scene.entities.has(entityId)) found.push({ entityId, component });
  }
  return found;
}

/**
 * One instance's overrides, and the path they are keyed by from where they were
 * written down to the entity being built.
 *
 * A scene places a room; the room places a lamp. Nudging that lamp is an
 * override on the *scene's* instance, keyed `inner/lampRoot` — there is no
 * component in the scene belonging to the room's own placement of the lamp,
 * because that placement lives in the room asset. Unity's `m_Modifications`
 * reach through nesting the same way, and for the same reason.
 */
interface OverrideLayer {
  overrides: Record<EntityId, PrefabOverride>;
  /**
   * Where the layer was written, as the entity it reaches through: `null` for
   * the instance's own, `inner` one prefab in, `a/b` two. An id, which is what
   * an override is keyed by.
   */
  prefix: EntityId | null;
}

/** Whether `id` names something in this prefab's own words: an entity it holds, or `inner/lampRoot`, one a prefab it places does. */
function namesIn(prefab: PrefabDoc, id: EntityId): boolean {
  const placement = instanceOwnerOf(id);
  return placement === null ? prefab.entities.has(id) : prefabInstanceOf(prefab, placement) !== undefined;
}

/** The key a layer holds an override for `local` under, from where the layer was written. */
function overrideKey(prefix: EntityId | null, local: EntityId): EntityId {
  return prefix === null ? local : instancedId(prefix, local);
}

function instantiate(
  registries: CoreRegistries,
  hostId: EntityId,
  prefab: PrefabDoc,
  component: PrefabInstanceComponent,
  prefabs: PrefabLibrary,
  ancestry: readonly AssetId[],
  inherited: readonly OverrideLayer[] = [],
): Produced {
  const produced: Produced = { entities: [], components: new Map() };

  // Nearest first, so the ones further out are applied last and win: what the
  // scene says about an object beats what the variant that placed it says,
  // which in turn beats the base. Same order of authority as Unity's.
  const layers: OverrideLayer[] = [{ overrides: component.overrides, prefix: null }, ...inherited];

  for (const local of prefab.entities.values()) {
    const copy: EntityDoc = {
      ...structuredClone(local),
      id: instancedId(hostId, local.id),
      // The prefab's root hangs under the entity that placed it, so the
      // instance's own transform is where the copy sits in the world.
      parent: local.id === prefab.root ? hostId : instancedId(hostId, local.parent ?? prefab.root),
      children: local.children.map((child) => instancedId(hostId, child)),
    };

    // The prefab's own components, copied — the instance may override them, and
    // an override that reached back into the asset would change every other
    // placement of it.
    const own = componentsOf(registries, prefab, local.id).map((held) => structuredClone(held));
    // A component that points at another entity — a script property declared
    // `type: 'entity'` — holds an id local to the prefab, which nothing in the
    // expanded scene answers to. Without this a prefab whose script targets its
    // own turret looked up an id that does not exist, once per instance.
    //
    // Before the overrides are laid over it: the scene's name entities as they
    // are drawn already. Renamed too, one that names the instance would name its
    // root instead, for Create Prefab gives both the same id. What this prefab
    // says of one it places is in a component of its own, so it is renamed here.
    let held = renameEntityReferences(registries, own, (id) =>
      namesIn(prefab, id) ? instancedId(hostId, id) : undefined,
    );

    for (const layer of layers) {
      const override = layer.overrides[overrideKey(layer.prefix, local.id)];
      if (override) held = applyPrefabOverride(registries, copy, held, override);
    }

    produced.entities.push(copy);
    for (const item of held) putComponent(produced, copy.id, item);

    // A prefab may place other prefabs. Expanding them here rather than in a
    // second pass keeps one instance's whole production in one block, which is
    // what the reuse check hands back untouched.
    const inner = held.find(
      (item): item is PrefabInstanceComponent => item.type === 'prefabInstance',
    );
    if (!inner) continue;

    const innerPrefab = prefabNamed(prefabs, inner.assetId);
    // A prefab that contains itself, however deep, has no finite expansion.
    if (!innerPrefab || ancestry.includes(innerPrefab.id)) continue;

    // Every layer gains one path segment rather than being re-keyed, which is
    // what makes this work at any depth without the expansion counting levels.
    const nested = instantiate(
      registries,
      copy.id,
      innerPrefab,
      inner,
      prefabs,
      [...ancestry, innerPrefab.id],
      layers.map((layer) => ({
        overrides: layer.overrides,
        prefix: overrideKey(layer.prefix, local.id),
      })),
    );
    produced.entities.push(...nested.entities);
    mergeTables(produced.components, nested.components);
  }

  return produced;
}

/**
 * Folds one override into an entity, in place.
 *
 * Exported because "apply overrides to the prefab" has to fold exactly the same
 * way the expansion does — a second implementation would drift, and the two
 * disagreeing is the shape of bug nobody finds until a scene is already wrong.
 */
export function applyPrefabOverride(
  registries: CoreRegistries,
  entity: EntityDoc,
  components: readonly ComponentDoc[],
  override: PrefabOverride,
): ComponentDoc[] {
  if (override.name !== undefined) entity.name = override.name;
  if (override.visible !== undefined) entity.visible = override.visible;
  if (override.transform) {
    entity.transform = { ...entity.transform, ...override.transform } as Transform;
  }

  const named = override.components ?? {};
  // Walked by the components the prefab has, each carrying its id, and the
  // override looked up by that id: an override is never read back for the id it
  // is keyed by. One naming a component the prefab no longer has is not reached,
  // which drops it rather than fails, as Unity does. By id this also covers the
  // case that used to be silent — an index still in range but pointing at a
  // different component, which is what the old scheme wrote onto the wrong one.
  return components.map((component): ComponentDoc => {
    // Own keys only: an id is what a file wrote, and `named['constructor']`
    // would answer with `Object`.
    const properties = Object.hasOwn(named, component.id) ? named[component.id] : undefined;
    if (properties === undefined) return component;
    // An override is stored data too, written against the type as it was, so
    // the type decodes what it makes. One that no longer
    // fits — a name where a collider's shape lives, a field the type has lost
    // — is not applied, and stays in the document as written, where an author
    // can see it and fix it; applied, the runtime would build nothing from it.
    // The id is never overridable: it is what this very lookup keys on.
    const definition = registries.components.get(component.type);
    if (definition === undefined) return component;
    const decoded = definition.decode({ ...component, ...properties, id: component.id }, []);
    return decoded.ok ? decoded.value : component;
  });
}

/**
 * A prefab file's JSON, as a document of this build, under the asset id its
 * reader knows it by: its sidecar's, or its key in a library. The file holds
 * no id of its own — a second copy is what a hand edit or a copied file makes
 * disagree with the first, and the asset's is the one every instance names.
 *
 * Read as a scene's file is, by the same reader of entities and tables: a
 * prefab is a scene without an environment, and two walks are how the two
 * would drift apart. A file of any other format is refused before anything
 * else in it is read (`PREFAB_FORMAT_VERSION`).
 */
export function decodePrefab(registries: CoreRegistries, value: unknown, assetId: AssetId): Decoded<PrefabDoc> {
  if (isRecord(value) && value['version'] !== PREFAB_FORMAT_VERSION) {
    return versionRefusal(value['version'], PREFAB_FORMAT_VERSION);
  }

  const file = new RecordReader(value);
  file.read('version', checks.number);
  const name = file.read('name', checks.string);
  const root = file.read('root', checks.entityId);
  const held = readHeld(registries, file);
  // The entity every other one hangs under, as the file wrote it — not the
  // stand-in of one refused already. One that is none of the prefab's is no
  // instance to make: each copy would hang under an entity named nothing.
  if (isRecord(value) && value['root'] === root && !held.entities.has(root)) {
    file.refuse('root', 'field.invalid', 'names no entity of this prefab');
  }
  const decoded = file.done<PrefabDoc>({ version: PREFAB_FORMAT_VERSION, id: assetId, name, root, ...held });
  if (decoded.ok) repairHierarchy({ entities: decoded.value.entities, rootOrder: [decoded.value.root] });
  return decoded;
}

/**
 * A prefab as its file's JSON, for `jsonOf` to write or `stableJson`: its file,
 * the bridge in and out, a build's manifest, a device. The tables and their
 * versions as a scene's file writes them, for the reason `sceneJsonOf` gives,
 * and no id: whoever receives it files it under the asset id it already knows.
 */
export function prefabJsonOf(registries: CoreRegistries, prefab: PrefabDoc): Readonly<Record<string, unknown>> {
  return {
    version: prefab.version,
    name: prefab.name,
    entities: prefab.entities,
    ...componentsJsonOf(registries, prefab),
    root: prefab.root,
  };
}
