import {
  isPlaceable,
  type AssetEntry,
  type AssetId,
  type AssetKind,
  type CoreRegistries,
  type EntityId,
  type EntityTemplate,
  type Registry,
  type Transform,
  type Vec3,
} from '@three-studio/core';
import { assetKindMime } from '../assets/assetDrag';
import { assetKindContribution, type AssetKindView, type DropTarget } from '../assets/kindView';
import { contained } from '../services/contained';
import type { DocumentsService } from '../services/documents';
import type { EditorServices } from '../services/services';
import type { EditorContext } from './command';
import { addEntity, refuseChildOfInstance } from './sceneCommands';

/*
 * The two ways a new thing enters the scene from the view: an entry of the Add
 * menu, placed where the view is pointed, and an asset dropped on it, placed
 * where it was let go. Both wait for Stop, and they ask here rather than in the
 * menu or the panel: neither decides anything, and the refusal can be tested.
 *
 * **Where an object created from the Add menu goes.**
 *
 * The positions the factories in `@three-studio/core` hand back used to be places:
 * a cube at `(0, 0.5, 0)`, a camera at `(0, 2, 8)`, always the same spot no
 * matter where the author was looking. Fly fifty metres from the origin, add a
 * cube, and it appears behind you — which is what "it lands in strange places"
 * meant.
 *
 * Here they are read as *offsets* from a placement point instead, which is what
 * makes them mean something: the camera's `(0, 2, 8)` becomes "two up and eight
 * back from what I am looking at", the point light's `(0, 3, 0)` becomes "three
 * metres above it", and the mesh's resting offset becomes "sitting on it".
 * Nothing needed a per-type rule.
 *
 * The point itself comes from `EditorViewport.placementPoint`, which is Unity's
 * and Unreal's answer: trace through the centre of the view, land on whatever
 * surface is there, fall back to the horizontal plane through the orbit pivot,
 * then to a fixed distance ahead.
 *
 * **Always at the root, never under the selection.** Unity parents a new object
 * to whatever happened to be selected and it is the single most complained-about
 * thing about its Add menu — you get a hierarchy you did not ask for from a
 * selection you had forgotten about. Unreal and Blender both add at the top and
 * leave nesting to a deliberate gesture, which is the drag in the hierarchy
 * panel or Cmd+G. This does the same.
 */

/**
 * The template's own transform, moved so it lands at `point`.
 *
 * Position only: rotation and scale describe how the thing sits, not where, and
 * a flat plane or an angled sun light means the same at every point.
 */
export function placedAt(transform: Transform, point: Vec3): Transform {
  const [x, y, z] = transform.position;
  return { ...transform, position: [point[0] + x, point[1] + y, point[2] + z] };
}

/** Whether the Add menu's entries can place anything now: what the menu greys on. */
export function canAddInView(documents: DocumentsService): boolean {
  return !documents.locked();
}

/**
 * Add through the Add menu: at the root, where the view is pointed.
 *
 * `null` while the game runs: refused, said in the toast, with nothing measured
 * or added — the menu greys its entries, and this is the refusal itself.
 */
export function addEntityInView(
  registries: CoreRegistries,
  { viewport, documents, play }: Pick<EditorServices, 'viewport' | 'documents' | 'play'>,
  template: EntityTemplate,
): EntityId | null {
  if (!canAddInView(documents)) {
    play.refuse();
    return null;
  }
  // No viewport means no view to place against — under vitest, or before the
  // canvas exists. The factory's own offset is then the whole answer.
  const hit = isPlaceable(registries, template) ? viewport.current()?.placementPoint() : undefined;
  if (hit) {
    // Positioned before insertion so the whole add stays one undo step.
    template.entity.transform = placedAt(template.entity.transform, [hit.x, hit.y, hit.z]);
  }
  return addEntity(documents, template);
}

/** Whether a drag over a target carries an asset some kind's view can place. */
export function acceptsAssetDrag(views: Registry<AssetKind, AssetKindView>, types: readonly string[]): boolean {
  return views.values().some((view) => view.place !== undefined && types.includes(assetKindMime(view.id)));
}

/**
 * A drop of an asset: what its kind's view places, at the point or under the
 * parent the drop names.
 *
 * A kind with nothing to place places nothing, and says nothing. Its drop does
 * arrive — the dock cancels every `dragover` over a panel — and everything that
 * was not a prefab or a sound used to fall through to a model, so a texture
 * dropped on the view made a model entity pointing at a picture: an entity that
 * could never load anything, with nothing to say why.
 *
 * Refused while the game runs, in the toast — the drop comes through the dock
 * during Play as well —, and under an entity a prefab produced, as a reparent
 * there is.
 */
export function placeAsset(views: Registry<AssetKind, AssetKindView>, ctx: EditorContext, assetId: AssetId, at: DropTarget): void {
  const { documents, assets, play, notifications, console } = ctx.services;
  const asset = assets.byId(assetId);
  const view = asset === undefined ? undefined : views.get(asset.kind);
  if (asset === undefined || view?.place === undefined) return;
  if (documents.locked()) {
    play.refuse();
    return;
  }
  if ('parent' in at && at.parent !== null && refuseChildOfInstance(notifications, at.parent)) return;
  contained(console, assetKindContribution(asset.kind), () => view.place?.(asset, at, ctx), undefined);
}

/**
 * What a drop of `asset` makes, placed as the drop says, in one undo step,
 * selected: at the point, or under the parent at its origin. With it, one
 * component of each type that comes with an asset of these settings
 * (`comesWith`), shaped from what the template holds.
 */
export function placeTemplate(ctx: EditorContext, asset: AssetEntry, template: EntityTemplate, at: DropTarget): EntityId {
  for (const type of ctx.registries.components.values()) {
    if (type.comesWith(asset.settings)) template.components.push(type.createFor(template.components));
  }
  // Positioned before insertion so the drop is a single undo step.
  template.entity.transform.position = dropPosition(at);
  return addEntity(ctx.services.documents, template, dropParent(at));
}

/** Where a drop puts what it places: at its point, else at its parent's origin. */
export function dropPosition(at: DropTarget): [number, number, number] {
  return 'point' in at ? [at.point[0], at.point[1], at.point[2]] : [0, 0, 0];
}

/** What a drop places under: its parent, else the root. */
export function dropParent(at: DropTarget): EntityId | null {
  return 'parent' in at ? at.parent : null;
}
