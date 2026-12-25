import {
  type AssetId,
  collectDescendants,
  componentsOf,
  copyUnknownComponentsOf,
  type CoreRegistries,
  createEntity,
  createEntityId,
  createPrefabInstance,
  deleteComponent,
  dropComponentsOf,
  eachComponent,
  type EntityDoc,
  type EntityId,
  expandPrefabs,
  findComponents,
  findPrefabInstances,
  fixedId,
  idMapOf,
  insertEntity,
  instancedId,
  instanceOwnerOf,
  isEntityId,
  PREFAB_ID_SEPARATOR,
  type PrefabDoc,
  prefabFromEntities,
  type PrefabInstanceComponent,
  prefabInstanceOf,
  prefabVariantOf,
  putComponent,
  renamedId,
  renameEntityReferences,
  sameData,
  type SceneDoc,
  setComponentsOf,
  splitInstancedId,
  prefabKind,
} from '@three-studio/core';
import type { DocumentsService } from '../services/documents';
import type { NotificationsService } from '../services/notifications';
import type { ViewportServices } from '../viewport/viewportServices';
import { revealAsset } from './assetCommands';
import { defineCommand, type Command, type EditorContext } from './command';
import { foldIntoPrefab, keptOnInstance, mergeOverrides, recordRenamed } from './prefabOverrides';

/**
 * Has what `scene` names, and what is `drawn` from its prefabs, follow its
 * entities to what they are called from now on. What names none of them is not
 * written: it stays the very component it was, and nothing drawn from it is
 * made again.
 */
function followRenamed(
  registries: CoreRegistries,
  scene: SceneDoc,
  drawn: SceneDoc,
  draft: SceneDoc,
  renamed: ReadonlyMap<EntityId, EntityId>,
): void {
  for (const [entityId, component] of eachComponent(scene)) {
    const definition = registries.components.get(component.type);
    const followed = definition?.renameEntities(component, (id) => renamedId(renamed, id)) ?? component;
    if (followed !== component) putComponent(draft, entityId, followed);
  }
  // Over the instances just written, which say it already where it was theirs.
  recordRenamed(registries, drawn, draft, renamed);
}

/**
 * Turns a selected entity and its children into a prefab asset, and replaces
 * it in the scene with an instance of that asset.
 *
 * Unity's "drag into the Project window", and it does the same two things at
 * once: writes the asset, then makes what you had into the first instance of
 * it. Leaving the original as loose entities would mean editing the prefab did
 * nothing to the thing you made it from, which nobody expects.
 */
export async function createPrefabFromEntity(
  registries: CoreRegistries,
  services: ViewportServices,
  entityId: EntityId,
): Promise<void> {
  const { assets, dialogs, notifications, documents } = services;
  const scene = documents.content();
  const entity = scene.entities.get(entityId);
  if (!entity) return;

  const name = await dialogs.askForText({
    title: 'Create Prefab',
    label: 'Name',
    defaultValue: entity.name,
    confirmLabel: 'Create',
  });
  if (name === null) return;

  try {
    const prefab = prefabFromEntities(name, scene, entityId);
    const { scene: before } = documents.expanded();
    // An instance it takes in may draw from its own prefab's file what names an
    // entity taken in with it. Said here, each instance of this one names its own.
    recordRenamed(registries, before, prefab, new Map([...prefab.entities.keys()].map((id) => [id, id])));
    const overrides = keptOnInstance(registries, before, prefab);
    const assetId = await assets.createDocument(prefabKind, name, prefab, prefab.id);
    // The prefab as this window read its file back, which is what an undo
    // finds there unless something changed it since.
    const created = assets.library(prefabKind).documents.get(assetId) ?? prefab;
    // What each of its entities is called once the instance draws it, the one it
    // is made of included: the instance takes that one's id and none of what it
    // carried, so a rope tied to a crate would be left holding no body.
    const renamed = new Map([...prefab.entities.keys()].map((id) => [id, instancedId(entityId, id)]));
    const content = documents.content();
    const { scene: drawn } = documents.expanded();

    documents.mutate(
      'Create prefab',
      (draft) => {
        const target = draft.entities.get(entityId);
        if (!target) return;

        followRenamed(registries, content, drawn, draft, renamed);
        // The sub-tree lives in the asset now; the scene keeps one entity that
        // points at it, and the transform that says where it stands.
        for (const id of collectDescendants(draft, entityId)) {
          draft.entities.delete(id);
          dropComponentsOf(draft, id);
        }
        target.children = [];
        // Dropped first, and not only replaced: what the entity carried of a
        // type this build does not define went into the prefab with the rest.
        dropComponentsOf(draft, entityId);
        setComponentsOf(draft, entityId, [{ ...createPrefabInstance(assetId), overrides }]);
      },
      {
        // Undoing the creation has to take the file back too, or the project
        // collects a prefab nothing points at every time someone changes their
        // mind. Redo writes it again under the *same* id — a fresh one would
        // leave the entity, restored by the undo patches, naming a prefab that
        // no longer answers to it. Written already, so the step writes nothing.
        writes: [{ kind: prefabKind.id, asset: assetId, name: created.name, before: null, after: created }],
      },
    );

    notifications.push({
      kind: 'success',
      title: `Prefab "${name}" created`,
      description:
        Object.keys(overrides).length === 0
          ? entity.name
          : 'What it names of this scene stays on this instance: a new one starts without it.',
    });
  } catch (cause) {
    notifications.push({
      kind: 'error',
      title: 'Could not create the prefab',
      description: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

/**
 * Places an instance of a prefab, optionally at a point in the world and under a
 * parent.
 *
 * `parentId` is new here: this used to push straight into `rootOrder`, its own
 * copy of what `insertEntity` does, so an instance could only ever be dropped at
 * the top of the scene.
 */
export function instantiatePrefab(
  { documents, assets }: Pick<ViewportServices, 'documents' | 'assets'>,
  assetId: AssetId,
  position: [number, number, number] = [0, 0, 0],
  parentId: EntityId | null = null,
): void {
  const prefab = assets.library(prefabKind).documents.get(assetId);
  const template = createEntity(prefab?.name ?? 'Prefab', [createPrefabInstance(assetId)]);
  template.entity.transform.position = position;

  documents.mutate(
    'Add prefab',
    (draft) => {
      insertEntity(draft, template, parentId);
    },
    // Inside the transaction, as `addEntity` does. Set after `mutate`, the
    // selection was in no entry: Redo brought the instance back unselected, and
    // a refused `mutate` would have selected an entity that did not exist.
    { select: [template.entity.id] },
  );
}

/**
 * Makes a prefab that is a variant of another.
 *
 * Unity's Prefab Variant: a red barrel that follows every change to the barrel
 * but keeps its own colour. It needs nothing new from the expansion — a prefab
 * whose root is an instance of another prefab already behaves exactly this way.
 *
 * The variant starts identical. What makes it differ is opened in Prefab Mode
 * and overridden there, which is where an override on a nested instance can be
 * reached at all.
 */
export async function createVariant(services: ViewportServices, baseAssetId: AssetId): Promise<AssetId | null> {
  const { assets, dialogs, notifications } = services;
  const base = assets.library(prefabKind).documents.get(baseAssetId);
  if (!base) {
    notifications.push({ kind: 'warning', title: 'That prefab is not in the project' });
    return null;
  }

  const name = await dialogs.askForText({
    title: 'Create Prefab Variant',
    label: 'Name',
    defaultValue: `${base.name} Variant`,
    confirmLabel: 'Create',
  });
  if (name === null) return null;

  try {
    const variant = prefabVariantOf(name, baseAssetId);
    const assetId = await assets.createDocument(prefabKind, name, variant, variant.id);
    notifications.push({
      kind: 'success',
      title: `Variant "${name}" created`,
      description: `Follows "${base.name}" until you override something.`,
    });
    return assetId;
  } catch (cause) {
    notifications.push({
      kind: 'error',
      title: 'Could not create the variant',
      description: cause instanceof Error ? cause.message : String(cause),
    });
    return null;
  }
}

/**
 * Puts one entity of an instance back the way its prefab has it.
 *
 * The counterpart to an override, and Unity's own answer to the complaint that
 * overrides accumulate invisibly: what can be changed per instance has to be
 * undoable per instance, or the prefab stops being the source of truth in
 * practice while still claiming to be one.
 */
export function revertOverride(documents: DocumentsService, expandedId: EntityId): void {
  const parts = splitInstancedId(expandedId);
  if (!parts) return;

  documents.mutate('Revert override', (draft) => {
    const component = draft.entities.has(parts.owner)
      ? prefabInstanceOf(draft, parts.owner)
      : undefined;
    if (component) delete component.overrides[parts.local];
  });
}

/**
 * Pushes an instance's overrides into the prefab asset, so every other instance
 * gets them too.
 *
 * The half of "edit a prefab" that matters. Without it the only way to change
 * one was to unpack, edit and re-create — which breaks the link on every other
 * instance, the exact thing a prefab exists to prevent. Unity calls it Apply
 * All; a full Prefab Mode is the same idea with an isolated view on top.
 */
export async function applyInstanceOverrides(
  registries: CoreRegistries,
  services: ViewportServices,
  entityId: EntityId,
): Promise<void> {
  const { assets, notifications, documents } = services;
  const scene = documents.content();
  const component = scene.entities.has(entityId) ? prefabInstanceOf(scene, entityId) : undefined;
  if (!component) return;

  const { assetId } = component;
  const prefab = assetId === null ? undefined : assets.library(prefabKind).documents.get(assetId);
  if (assetId === null || !prefab) {
    notifications.push({
      kind: 'warning',
      title: 'Nothing to apply to',
      description: 'This instance points at a prefab that is not in the project.',
    });
    return;
  }

  const { scene: drawn } = documents.expanded();
  const { after, applied, kept, namesScene, refused } = foldIntoPrefab(registries, drawn, prefab, entityId, component);
  if (!sameData(kept, component.overrides)) {
    documents.mutate(
      'Apply prefab overrides',
      (draft) => {
        const target = draft.entities.has(entityId) ? prefabInstanceOf(draft, entityId) : undefined;
        // What the prefab took goes: it is the prefab's value now, and an
        // override that repeats what it overrides is the thing that later looks
        // like a change nobody made.
        if (target) target.overrides = kept;
      },
      // One step. Writing the asset and clearing what it replaced is one action
      // to the user, and two entries would need two Cmd+Z to undo cleanly.
      { writes: [{ kind: prefabKind.id, asset: assetId, name: prefab.name, before: prefab, after }] },
    );
  }

  const instances = findPrefabInstances(assetId, scene).length;
  const sent =
    applied === 0 ? null : `${applied} override${applied === 1 ? '' : 's'}, now on ${instances} instance${instances === 1 ? '' : 's'}.`;
  const types = [...refused].map((type) => {
    const known = registries.components.get(type);
    return known ? `${known.label} (no longer fits)` : `${type} (module not installed)`;
  });
  const left = types.length === 0 ? null : `What it changes of ${types.join(', ')} stays on this instance.`;
  const named = namesScene ? 'What names this scene stays on this instance.' : null;
  notifications.push({
    kind: left ? 'warning' : sent ? 'success' : 'info',
    title: sent ? `Applied to "${prefab.name}"` : `Nothing to apply to "${prefab.name}"`,
    description:
      [sent, left, named].filter((line) => line !== null).join(' ') ||
      'The prefab already says the same, except where this instance stands.',
  });
}

/** Drops every override on an instance, restoring the prefab as authored. */
export function revertInstanceOverrides(
  documents: DocumentsService,
  notifications: NotificationsService,
  entityId: EntityId,
): void {
  const count = Object.keys(overridesOf(documents, entityId)).length;
  if (count === 0) return;

  documents.mutate('Revert prefab overrides', (draft) => {
    const component = draft.entities.has(entityId) ? prefabInstanceOf(draft, entityId) : undefined;
    if (component) component.overrides = {};
  });
  notifications.push({ kind: 'success', title: `Reverted ${count} override${count === 1 ? '' : 's'}` });
}

/**
 * The prefab an instance points at, and every other entity placing the same one.
 *
 * `null` for anything that is not an instance, so callers can use it as the
 * test for "does this row get prefab actions at all".
 */
export function instanceInfo(
  { documents, assets }: Pick<ViewportServices, 'documents' | 'assets'>,
  entityId: EntityId,
): { assetId: AssetId | null; name: string; siblings: EntityId[]; missing: boolean } | null {
  const scene = documents.content();
  const component = scene.entities.has(entityId) ? prefabInstanceOf(scene, entityId) : undefined;
  if (!component) return null;

  const { assetId } = component;
  const prefab = assetId === null ? undefined : assets.library(prefabKind).documents.get(assetId);
  return {
    assetId,
    name: prefab?.name ?? 'Missing prefab',
    siblings: findPrefabInstances(assetId, scene),
    missing: prefab === undefined,
  };
}

/**
 * Selects every instance of the same prefab.
 *
 * Unity's "Select Instances", and the answer to the question anyone asks before
 * editing a prefab: what exactly am I about to change.
 */
export function selectInstancesOf(
  services: Pick<ViewportServices, 'documents' | 'assets' | 'notifications'>,
  entityId: EntityId,
): void {
  const { documents, notifications } = services;
  const info = instanceInfo(services, entityId);
  if (!info) return;

  documents.select(info.siblings);
  notifications.push({
    kind: 'info',
    title: `${info.siblings.length} instance${info.siblings.length === 1 ? '' : 's'} of "${info.name}"`,
  });
}

/** The overrides an instance carries, empty for anything that is not one. */
export function overridesOf(documents: DocumentsService, entityId: EntityId): Record<string, unknown> {
  const scene = documents.content();
  if (!scene.entities.has(entityId)) return {};
  return prefabInstanceOf(scene, entityId)?.overrides ?? {};
}

/**
 * The types this editor lacks the module of whose components, held by `prefab`,
 * only that module could bring into the scene: the instance changes one, and
 * folding the change in takes its type; or the scene holds some of another
 * version, where its file records one per type. The others go as found.
 */
function typesNeedingTheirModule(scene: SceneDoc, prefab: PrefabDoc, { overrides }: PrefabInstanceComponent): string[] {
  return [...prefab.unknownComponents]
    .filter(([type, { version, components }]) => {
      const here = scene.unknownComponents.get(type);
      const atAnotherVersion = here !== undefined && here.components.size > 0 && here.version !== version;
      return [...components].some(([localId, held]) => {
        const changed = overrides[localId]?.components ?? {};
        return atAnotherVersion || [...held.keys()].some((id) => Object.hasOwn(changed, id));
      });
    })
    .map(([type]) => type);
}

/**
 * Replaces an instance with ordinary entities, as Unity's "Unpack Prefab" does.
 *
 * One-way on purpose. The contents stop following the asset, which is the point
 * — the alternative, a link that is sometimes live, is the thing nobody can
 * reason about later. So nothing may be lost on the way: the instance that led
 * to it is gone, and what cannot be kept refuses the gesture instead.
 */
export function unpackPrefabInstance(
  registries: CoreRegistries,
  { documents, assets, notifications }: Pick<ViewportServices, 'documents' | 'assets' | 'notifications'>,
  entityId: EntityId,
): void {
  const scene = documents.content();
  const prefabs = assets.library(prefabKind).documents;
  const host = scene.entities.get(entityId);
  const component = host === undefined ? undefined : prefabInstanceOf(scene, entityId);
  if (!host || !component) return;

  const prefab = component.assetId === null ? undefined : prefabs.get(component.assetId);
  if (!prefab) {
    notifications.push({
      kind: 'warning',
      title: 'Nothing to unpack',
      description: 'This instance points at a prefab that is not in the project.',
    });
    return;
  }

  const needed = typesNeedingTheirModule(scene, prefab, component);
  if (needed.length > 0) {
    notifications.push({
      kind: 'warning',
      title: `Could not unpack "${prefab.name}"`,
      description: `Bringing its ${needed.join(', ')} components into the scene takes their module, which is not installed.`,
    });
    return;
  }

  // Expanded with the same function the runtime uses, on a scene holding only
  // this instance. Rebuilding the walk here would be a second implementation
  // of the thing that decides what an instance looks like.
  const { scene: expanded } = expandPrefabs(
    registries,
    { ...scene, entities: new Map([[entityId, host]]), rootOrder: [entityId] },
    prefabs,
  );
  const owned = [...expanded.entities.values()].filter(
    (entity) => instanceOwnerOf(entity.id) === entityId,
  );

  // What this instance says of a prefab further in goes on the placement it is
  // reached through, which stays an instance and expands from what it holds.
  for (const [path, override] of idMapOf(component.overrides, isEntityId)) {
    const inside = splitInstancedId(path);
    const placement = inside === null ? undefined : prefabInstanceOf(expanded, instancedId(entityId, inside.owner));
    if (inside === null || placement === undefined) continue;
    placement.overrides[inside.local] = mergeOverrides(placement.overrides[inside.local], override);
  }

  // One level, as Unity's "Unpack Prefab" does — a prefab this one places stays
  // an instance. Its contents are still in `owned`, and re-expand from the
  // component the host keeps, so writing them out too would double them.
  const nestedHosts = owned
    .filter((entity) => prefabInstanceOf(expanded, entity.id) !== undefined)
    .map((entity) => `${entity.id}${PREFAB_ID_SEPARATOR}`);
  const produced = owned.filter((entity) => !nestedHosts.some((h) => entity.id.startsWith(h)));
  const { scene: drawn } = documents.expanded();

  documents.mutate('Unpack prefab', (draft) => {
    const target = draft.entities.get(entityId);
    if (!target) return;

    // Fresh ids. An expanded id names the instance it came from, and these
    // entities no longer belong to one — keeping it would leave every reader of
    // `instanceOwnerOf` pointing at an instance that does not exist any more.
    const renamed = new Map(produced.map((entity) => [entity.id, createEntityId()]));
    const rename = (id: EntityId) => renamed.get(id) ?? id;
    // Before the instance goes: it may name its own contents, and written after
    // it would be back.
    followRenamed(registries, scene, drawn, draft, renamed);

    // The instance component goes; everything else the author put on the host
    // stays, which is what "unpack" means.
    for (const instance of findComponents(draft, entityId, 'prefabInstance')) {
      deleteComponent(draft, entityId, instance.id);
    }

    for (const entity of produced) {
      const copy: EntityDoc = structuredClone(entity);
      copy.id = rename(copy.id);
      copy.parent = copy.parent === null ? null : rename(copy.parent);
      copy.children = copy.children.map(rename);
      draft.entities.set(copy.id, copy);
      // Read from the expansion, not from the draft: these entities only exist
      // in the expanded scene, and their components with them, made for this
      // gesture alone.
      //
      // What they name among themselves follows them: a door's hinge named
      // `host/frame`, an id gone with the instance. Inside a prefab one of them
      // places, `host/inner/leaf` follows its host's new id, where it will expand.
      setComponentsOf(
        draft,
        copy.id,
        renameEntityReferences(registries, componentsOf(registries, expanded, entity.id), (id) => renamedId(renamed, id)),
      );

      // Appended, never assigned: whatever the author parented under the
      // instance is already in `children` and is not ours to drop.
      if (entity.parent === entityId) target.children.push(copy.id);
    }
    // From the prefab: an expansion is what is drawn, and carries no component
    // of a type nobody here defines.
    for (const localId of prefab.entities.keys()) {
      copyUnknownComponentsOf(prefab, localId, draft, rename(instancedId(entityId, localId)));
    }
  });

  notifications.push({ kind: 'success', title: `Unpacked "${prefab.name}"` });
}

/*
 * The prefab gestures, as commands.
 *
 * The commands used to leave these out, on the grounds that they were "decided
 * in exactly one place, and a registry earns its keep by removing a second".
 * **That was no longer true when it was checked.** Four of them are decided
 * twice — once in the hierarchy's context menu and once in the prefab
 * component's Inspector schema — and the two did not agree:
 *
 * - **Apply Overrides** and **Revert Overrides** are greyed by the hierarchy
 *   when the instance carries no overrides, and were live buttons in the
 *   Inspector. Pressing them there did nothing at all.
 * - **Show in Project** is greyed by the hierarchy when the prefab asset is
 *   missing; the Inspector offered it and swallowed the click.
 * - **Unpack** and **Select All Instances** had no verdict in the Inspector.
 *
 * One `can()` each, and both callers ask it.
 *
 * `instantiatePrefab` stays a function: it is called with the point a drop
 * landed on, which makes it a parameterised mutation rather than something a
 * person can ask for by name. Same boundary as the rest of the layer.
 */

/** The one entity this context names, or `undefined` when it names none or several. */
function only(ctx: EditorContext): EntityId | undefined {
  return ctx.selection.isSingle ? (ctx.selection.primary ?? undefined) : undefined;
}

/** The prefab instance this context names, if it names exactly one that is one. */
function instance(ctx: EditorContext) {
  const entityId = only(ctx);
  return entityId === undefined ? null : instanceInfo(ctx.services, entityId);
}

/** Whether the named instance has anything to apply or revert. */
function hasOverrides(ctx: EditorContext): boolean {
  const entityId = only(ctx);
  return entityId !== undefined && Object.keys(overridesOf(ctx.services.documents, entityId)).length > 0;
}

export const createPrefab = defineCommand({
  id: fixedId('command', 'createPrefab'),
  label: () => 'Create Prefab…',
  writesScene: true,
  // One entity and its children. A prefab of several unrelated roots would
  // need a wrapper nobody asked for.
  can: (ctx) => only(ctx) !== undefined,
  run: async (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) await createPrefabFromEntity(ctx.registries, ctx.services, entityId);
  },
});

export const createPrefabVariant = defineCommand({
  id: fixedId('command', 'createPrefabVariant'),
  label: () => 'Create Variant…',
  can: (ctx) => instance(ctx)?.missing === false,
  run: async (ctx) => {
    const info = instance(ctx);
    if (info && !info.missing && info.assetId !== null) await createVariant(ctx.services, info.assetId);
  },
});

export const selectPrefabInstances = defineCommand({
  id: fixedId('command', 'selectPrefabInstances'),
  // The count is the question anyone asks before editing a prefab: what
  // exactly am I about to change. The hierarchy already put it in its label;
  // saying it here is what gets it into the Inspector's button as well.
  label: (ctx) => {
    const info = instance(ctx);
    return info ? `Select All Instances (${info.siblings.length})` : 'Select All Instances';
  },
  can: (ctx) => instance(ctx) !== null,
  run: (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) selectInstancesOf(ctx.services, entityId);
  },
});

export const applyPrefabOverrides = defineCommand({
  id: fixedId('command', 'applyPrefabOverrides'),
  label: () => 'Apply Overrides to Prefab',
  writesScene: true,
  can: (ctx) => instance(ctx) !== null && hasOverrides(ctx),
  run: async (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) await applyInstanceOverrides(ctx.registries, ctx.services, entityId);
  },
});

export const revertPrefabOverrides = defineCommand({
  id: fixedId('command', 'revertPrefabOverrides'),
  label: () => 'Revert All Overrides',
  writesScene: true,
  can: (ctx) => instance(ctx) !== null && hasOverrides(ctx),
  run: (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) revertInstanceOverrides(ctx.services.documents, ctx.services.notifications, entityId);
  },
});

export const unpackPrefab = defineCommand({
  id: fixedId('command', 'unpackPrefab'),
  label: () => 'Unpack Prefab',
  writesScene: true,
  can: (ctx) => instance(ctx) !== null,
  run: (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) unpackPrefabInstance(ctx.registries, ctx.services, entityId);
  },
});

/**
 * Takes one produced entity back to what the prefab says it should be.
 *
 * Its id is an *expanded* one — `owner:local` — so `can()` is whether it
 * splits, which is the same question `run` asks before touching the document.
 */
export const revertEntityOverride = defineCommand({
  id: fixedId('command', 'revertEntityOverride'),
  label: () => 'Revert to Prefab',
  writesScene: true,
  can: (ctx) => {
    const entityId = only(ctx);
    return entityId !== undefined && splitInstancedId(entityId) !== null;
  },
  run: (ctx) => {
    const entityId = only(ctx);
    if (entityId !== undefined) revertOverride(ctx.services.documents, entityId);
  },
});

/** The entity that placed the produced entity this context names, if it names exactly one. */
function ownerOf(ctx: EditorContext): EntityId | undefined {
  const entityId = only(ctx);
  return entityId === undefined ? undefined : splitInstancedId(entityId)?.owner;
}

/**
 * The prefab the one entity this context names comes from — an instance's own,
 * or its owner's for an entity a prefab produced — when the project holds it.
 */
function prefabAssetOf(ctx: EditorContext): AssetId | undefined {
  const entityId = only(ctx);
  if (entityId === undefined) return undefined;
  const info = instanceInfo(ctx.services, ownerOf(ctx) ?? entityId);
  return info === null || info.missing || info.assetId === null ? undefined : info.assetId;
}

/**
 * The prefab in the Project panel, from an instance or from what it produced.
 * Refused for a missing prefab: there is no tile to show, and a row that
 * swallows the click says less than a greyed one.
 */
export const revealPrefab = defineCommand({
  id: fixedId('command', 'revealPrefab'),
  label: () => 'Show Prefab in Project',
  can: (ctx) => prefabAssetOf(ctx) !== undefined,
  run: (ctx) => {
    const assetId = prefabAssetOf(ctx);
    if (assetId !== undefined) revealAsset.run({ ...ctx, assetId });
  },
});

/** From an entity a prefab produced to the instance that placed it, which is what can be edited in the scene. */
export const selectInstanceOwner = defineCommand({
  id: fixedId('command', 'selectInstanceOwner'),
  label: () => 'Select Prefab Instance',
  can: (ctx) => ownerOf(ctx) !== undefined,
  run: (ctx) => {
    const owner = ownerOf(ctx);
    if (owner !== undefined) ctx.services.documents.select([owner]);
  },
});

export const PREFAB_COMMANDS: readonly Command[] = [
  createPrefab,
  createPrefabVariant,
  selectPrefabInstances,
  applyPrefabOverrides,
  revertPrefabOverrides,
  unpackPrefab,
  revertEntityOverride,
  revealPrefab,
  selectInstanceOwner,
];
