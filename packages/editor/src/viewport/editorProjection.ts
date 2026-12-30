import {
  documentsOf,
  prefabKind,
  type AssetId,
  type EntityId,
  type ExpandedScene,
  type PrefabDoc,
  type SceneDoc,
} from '@three-studio/core';
import { World, forgetRenderLists, type SceneBinder, type WorldOptions } from '@three-studio/runtime';
import { GridHelper, Group, type Scene } from 'three/webgpu';
import { reloadedSince, type AssetReloads, type AssetsService } from '../services/assets';
import type { ConsoleService } from '../services/console';
import type { DocumentsService } from '../services/documents';
import type { ViewportRegistries } from './viewportRegistries';
import { SelectionOutline } from './SelectionOutline';
import { ViewportOverlay } from './overlay/ViewportOverlay';

/**
 * Everything this projection lays over the scene, and a build will not.
 *
 * The list is the deliverable, not a convenience. Three modes project the same
 * `SceneDoc` — the edit view, Play, and an exported build — and until this
 * existed the difference between the first and the other two was not written
 * down anywhere: it had to be deduced by reading a thousand lines of viewport.
 * A difference that is **stated** is a decision; a difference that has to be
 * **discovered** is what a bug report looks like.
 *
 * Each name is a `Group` parented directly to the projection's `Scene`. The
 * edit view has one more thing to itself: what the drawings registered for it
 * alone (`only: 'edit'`) put there — the default lights, which change what is
 * *lit*. Together they are `scene.children` minus the binder's root. Anything
 * that differs between the modes and is neither is a bug, and the parity test
 * is what says so.
 */
export const EDITOR_OVERLAYS = [
  'EditorGrid', // The two GridHelpers, the ground plane.
  'EntityMarkers', // The click target of whatever draws nothing.
  'SelectionHelpers', // Light cones and camera frustums, while selected.
  'SelectionOutline',
  'TransformGizmo',
  'ToolDrawing', // What the active tool draws: a brush's ring. Empty under the kernel's tools.
] as const;

/**
 * A world's options, as Play is handed them, and the overlays: the two halves
 * this projection exists to keep comparable take one argument list, since one
 * that differed would be a difference the parity test cannot see.
 */
export interface EditorProjectionOptions extends WorldOptions {
  /** The editor's document, which the edit view draws. */
  document: SceneDoc;
  /** What the world draws with, and what each type draws about itself in the edit view: its marker, its helper. */
  registries: WorldOptions['registries'] & Pick<ViewportRegistries, 'overlays'>;
  /** Where a helper that throws is said. */
  console: ConsoleService;
  /** The assets loaded again when `libraries` was read: `follow` mounts again what names one counted since. */
  reloads: AssetReloads;
}

/**
 * The edit view's half of the projection.
 *
 * What the editor's three.js `Scene` holds, and nothing about how it is drawn:
 * no renderer, no canvas, no frame loop, no Play cycle. That is the whole point
 * of the file. Those belong to `EditorViewport`, which owns a GPU device and
 * therefore cannot be built in a test — while everything worth comparing
 * against a running `World` is right here, and builds under bare Node.
 *
 * `renderer` stays optional, which is the type saying the same thing: the one
 * job that needs a device is capturing an analytic sky, and a projection built
 * without one is left on its background colour rather than failing.
 */
export interface EditorProjection {
  /** The edit view's world: the document drawn, nothing simulated. */
  readonly world: World;
  readonly scene: Scene;
  readonly binder: SceneBinder;
  readonly overlay: ViewportOverlay;
  readonly outline: SelectionOutline;
  /**
   * Empty as built. `TransformControls` needs a canvas, so the viewport is what
   * fills this in — but the name has to be here, or the projection would be
   * missing one of its six only when nobody was holding a mouse.
   */
  readonly transformGizmo: Group;
  /** What the active tool draws, in the edit view only: never in Play or a build. */
  readonly toolDrawing: Group;
  /**
   * Held on to, unlike the other overlays the scene owns outright, for the Scene
   * view's Grid toggle. Hiding it is a choice about the view and leaves the
   * projection as it was: the group is still there, still on the list.
   */
  readonly grid: Group;
  /**
   * Brings what is drawn to the window's active document: what changed since
   * the last call, and the libraries by identity — a material or a prefab
   * edited moves no entity, yet what is drawn changed, and the assets service
   * makes new ones whenever a document moves.
   *
   * Another document made active — a prefab opened or left, another scene
   * loaded — reads as a whole-document change: the binder unmounts whatever
   * the new one lacks and lets go of what it held, which the cache keeps idle
   * within its budget.
   *
   * The viewport calls it each frame the edit view is drawn. Here rather than
   * there so that a test can drive it under Node: what the edit world holds
   * after ten switches is this projection's state and nothing else's.
   */
  follow(documents: DocumentsService, assets: AssetsService): void;
}

export function createEditorProjection(options: EditorProjectionOptions): EditorProjection {
  // A world that runs no simulation: the drawing mounts as it does in Play,
  // and nothing else is built. Its binder puts `binder.root` into its scene,
  // then what the drawings add, which is why the overlays go in afterwards: the
  // six that remain, in order, are exactly `EDITOR_OVERLAYS`.
  const world = World.edit(options);
  const { scene, binder } = world;

  const overlay = new ViewportOverlay(binder, options.registries.overlays, options.console);
  const outline = new SelectionOutline();
  const transformGizmo = new Group();
  transformGizmo.name = 'TransformGizmo';
  const toolDrawing = new Group();
  toolDrawing.name = 'ToolDrawing';
  const grid = buildGrid();

  /*
   * Children of the `Scene` itself, whose matrix is the identity — and that is
   * a requirement, not a tidy default. Three's light and camera helpers take
   * the world matrix of whatever they annotate as their own, so a parent
   * carrying a transform would offset every one of them. They used to hang from
   * a container group for exactly this reason; a `Scene` is the same guarantee
   * with one fewer node, and one that cannot be given a transform by accident.
   */
  scene.add(
    grid,
    overlay.markers,
    overlay.annotations,
    outline.root,
    transformGizmo,
    toolDrawing,
  );

  /** This consumer's own place in the documents' revision log. */
  let seen = 0;
  /** The prefabs as the last call read them: unread, so the first call makes a full pass. */
  let prefabs: ReadonlyMap<AssetId, PrefabDoc> | null = null;
  /** What the last expansion produced; see `expandDirty`. */
  let sources: ExpandedScene['sources'] = new Map();
  /** The assets' reload count this view has followed to. */
  let reloadsSeen = options.reloads.count;

  const follow = (documents: DocumentsService, assets: AssetsService): void => {
    // Its own place in the log, asked for and never cleared. The old channel was
    // a shared buffer that the first consumer to run emptied for everyone else,
    // which is why there could only ever be one viewport.
    const changes = documents.changesSince(seen);
    seen = changes.revision;
    // An identity, a map lookup and a count compared, every frame.
    const { libraries, reloads } = assets.store.getState();
    const librariesMoved = libraries !== world.libraries;
    const placed = documentsOf(libraries, prefabKind);
    const prefabsMoved = placed !== prefabs;
    prefabs = placed;
    // Assets that came, or applied with new settings.
    const reloaded = reloads.count === reloadsSeen ? null : reloadedSince(reloads, reloadsSeen);
    reloadsSeen = reloads.count;

    const entities = changes.entities === '*' ? undefined : changes.entities;
    const touchedEntities = entities === undefined || entities.size > 0;
    if (!touchedEntities && !changes.environment && !librariesMoved && !prefabsMoved && reloaded === null) return;

    // The binder, the picker and the physics world all take a plain `SceneDoc`.
    // Expanding here is what keeps them from each needing to know what a prefab
    // is; the shared expansion hands back the same entity objects for anything
    // untouched, so nothing gets rebuilt.
    const expanded = documents.expanded();
    const drawn = expanded.scene;

    /*
     * A library change is not an entity change, and that distinction is the
     * point of carrying it separately.
     *
     * Editing a material or a prefab touches no entity, yet changes what is
     * drawn. A material is brought up to date by the drawing that holds it, and
     * no entity is read again: a full reconcile per material tint is what it
     * once cost. A prefab changes what the *expansion produces*, so entities
     * appear and vanish and there is nothing to name: the pass is full. Which
     * is why the prefabs are compared apart.
     */
    if (librariesMoved) binder.setLibraries(libraries);
    // What names one, mounted again — the cache forgot what it had of it, so it
    // loads afresh —, and synced with the rest.
    const remounted = reloaded === null ? [] : binder.remountNaming(reloaded);

    const dirty = prefabsMoved ? undefined : expandDirty(entities, sources, expanded.sources);
    const merged = dirty === undefined ? undefined : new Set([...dirty, ...remounted]);
    // Recorded after the dirty set is built: a deleted instance is only in the
    // previous expansion, and that is where its contents are named.
    sources = expanded.sources;

    binder.sync(drawn, merged);
    /*
     * A full pass — another document made active, a prefab table moved — can
     * take down every object three's render lists last drew, and a list no pass
     * draws again keeps them: the shadow list of a light that left kept each
     * mesh it last drew, with its material and its geometry. The reload a scene
     * switch used to be freed them; in place, nothing did. A game's world
     * forgets its lists as a scene leaves, for the same reason: see
     * `forgetRenderLists`.
     */
    if (merged === undefined) forgetRenderLists(options.renderer);
    // The same dirty set, and for the same reason: deciding whether an entity
    // carries a marker means reading the entity table, which is exactly the scan the
    // component tables kept out of the frame loop. What runs per frame is only the placing.
    overlay.sync(drawn, merged);
  };

  return { world, scene, binder, overlay, outline, transformGizmo, toolDrawing, grid, follow };
}

/**
 * The ids the binder has to re-read, including the ones no document names.
 *
 * An instance's contents are derived, so the ids the revision log collects
 * from the document can never mention them. The first answer to that was to
 * reconcile the whole scene whenever any instance changed, and it cost 426ms
 * per edit at two thousand instances: the editor became unusable at exactly
 * the scale prefabs exist for.
 *
 * The expansion already records what each instance produced, so the ids are
 * there to be named. Both expansions are consulted: an instance pointed at a
 * different prefab produces different ids, and the ones it used to produce
 * have to be taken down.
 */
function expandDirty(
  dirty: ReadonlySet<EntityId> | undefined,
  before: ExpandedScene['sources'],
  after: ExpandedScene['sources'],
): ReadonlySet<EntityId> | undefined {
  if (dirty === undefined) return undefined;

  const expanded = new Set(dirty);
  for (const id of dirty) {
    for (const made of before.get(id)?.produced.entities ?? []) expanded.add(made.id);
    for (const made of after.get(id)?.produced.entities ?? []) expanded.add(made.id);
  }
  return expanded;
}

function buildGrid(): Group {
  const grid = new Group();
  grid.name = 'EditorGrid';

  // Two tiers, like Unity: metre cells near the origin, ten-metre cells beyond.
  // Values are well above the background so the ground plane reads at a glance.
  const fine = new GridHelper(200, 200, 0x7d858e, 0x4d545b);
  const coarse = new GridHelper(2000, 200, 0x8a939d, 0x5a6269);
  coarse.position.y = -0.001; // Avoid z-fighting with the fine grid.

  for (const helper of [fine, coarse]) {
    const material = helper.material;
    material.transparent = true;
    material.opacity = 0.85;
    material.depthWrite = false;
    helper.renderOrder = -1;
    grid.add(helper);
  }
  return grid;
}
