import type { AssetId, AssetKind, Disposable, DrawingId, SceneDoc } from '@three-studio/core';
import type { Intersection, Object3D } from 'three/webgpu';
import type { SystemContext } from './systems/ComponentSystem';

/**
 * What draws beside the component systems, registered as they are: what reads
 * every mesh of the scene at once — the batches —, or what belongs to no entity
 * of it.
 *
 * Made with each world, the edit view's included, which has no subsystem: it
 * simulates nothing.
 */
export interface DrawingDefinition {
  readonly id: DrawingId;
  /**
   * Its rank among them: they are made, and told of each thing below, the lowest
   * first. Declared, so that a module's, registered after the kernel's, comes
   * where it has to.
   */
  readonly order: number;
  /** Made with the edit view's world alone, never in Play nor in a build. */
  readonly only?: 'edit';
  /** Made before anything mounts, on the context the world's systems are handed. */
  create(ctx: SystemContext): Drawing;
}

/** One world's. Each hook is one that a drawing needs, told once however much changed. */
export interface Drawing extends Disposable {
  /** Before the entities of `document` are drawn: the world's, or a scene's still building, hidden and drawn from its own. */
  beforeSync?(document: SceneDoc): void;
  /** Once the world's document is drawn. Never for a building scene's, which nobody sees. */
  afterSync?(document: SceneDoc): void;
  /** An entity was shown, hidden, removed or given another parent, or a scene was started. */
  visibilityChanged?(): void;
  /** `ctx.libraries` holds other documents of this kind. */
  libraryChanged?(kind: AssetKind): void;
  /** The asset cache has forgotten these, whose file or settings changed: what was made of them is asked for again. */
  reloaded?(assetIds: ReadonlySet<AssetId>): void;
  /** Before each draw, once every world matrix is computed. */
  renderPrep?(): void;
  /** What a ray hit when it is this drawing that drew it: the member of a batch, not the batch. */
  objectAt?(hit: Intersection): Object3D | undefined;
}

export function defineDrawing(definition: DrawingDefinition): DrawingDefinition {
  return definition;
}
