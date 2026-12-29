import { assertDefined, documentsOf, fixedId, type AssetId, type AssetKind, type Disposable } from '@three-studio/core';
import { materialKind, type MaterialDef } from '@three-studio/render3d/core';
import { defineDrawing, type Drawing, type SystemContext } from '@three-studio/runtime';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { buildMaterial, drawsTexture, patchMaterial, sameTextureSlots, type BuiltMaterial } from './material';

/** A material of the project, as one mesh or one model wears it. */
export interface MaterialHold extends Disposable {
  /** What to wear now; `null` while the project has no such material, and what holds it draws its own. */
  readonly material: MeshStandardNodeMaterial | null;
}

/** Told that what a hold gives is another material, or none. */
type Follow = () => void;

interface Shared {
  /** The document it was built from or last written with, `undefined` where the project has none. */
  definition: MaterialDef | undefined;
  built: BuiltMaterial | null;
  /** One per hold. */
  readonly holders: Set<{ readonly follow: Follow }>;
}

/**
 * The project's materials that something wears, each built once for all of it.
 *
 * What becomes of one that is edited is decided here, once, and what wears it
 * is told only when it has to put another on. Each mesh used to decide that for
 * itself, against the definition it had last seen: of N meshes on one material
 * whose map changed, each built another and freed the one before, which the
 * previous mesh had just put on, and N - 1 of them went on drawing materials
 * already freed.
 *
 * A colour or a strength is written on the material in place: nothing is told,
 * nothing is read again, and no pipeline is compiled.
 */
export class SharedMaterials implements Drawing {
  private readonly shared = new Map<AssetId, Shared>();

  constructor(private readonly ctx: SystemContext) {}

  /**
   * Holds the material `assetId` names. `follow` is called each time
   * `material` becomes another — its map changed, the asset came, went or was
   * loaded again —, never for what is written in place.
   */
  hold(assetId: AssetId, follow: Follow): MaterialHold {
    const shared = this.shared.get(assetId) ?? this.open(assetId);
    const holder = { follow };
    shared.holders.add(holder);
    return {
      get material() {
        return shared.built?.material ?? null;
      },
      dispose: () => {
        if (!shared.holders.delete(holder) || shared.holders.size > 0) return;
        this.shared.delete(assetId);
        this.retire(shared);
      },
    };
  }

  libraryChanged(kind: AssetKind): void {
    if (kind !== materialKind.id) return;
    for (const [assetId, shared] of this.shared) {
      const { definition: before, built } = shared;
      const definition = this.definitionOf(assetId);
      if (definition === before) continue;
      shared.definition = definition;
      if (built !== null && before !== undefined && definition !== undefined && sameTextureSlots(before, definition)) {
        patchMaterial(built, definition);
      } else this.rebuild(shared);
    }
  }

  /** An image loaded again is another texture, as another map is. */
  reloaded(assetIds: ReadonlySet<AssetId>): void {
    for (const shared of this.shared.values()) {
      const { definition } = shared;
      if (definition !== undefined && [...assetIds].some((id) => drawsTexture(definition, id))) this.rebuild(shared);
    }
  }

  /** How many are worn. */
  get size(): number {
    return this.shared.size;
  }

  dispose(): void {
    for (const shared of this.shared.values()) this.retire(shared);
    this.shared.clear();
  }

  private open(assetId: AssetId): Shared {
    const definition = this.definitionOf(assetId);
    const shared: Shared = { definition, built: this.build(definition), holders: new Set() };
    this.shared.set(assetId, shared);
    return shared;
  }

  private rebuild(shared: Shared): void {
    this.retire(shared);
    shared.built = this.build(shared.definition);
    for (const { follow } of [...shared.holders]) follow();
  }

  private build(definition: MaterialDef | undefined): BuiltMaterial | null {
    return definition === undefined ? null : buildMaterial(definition, this.ctx.assets);
  }

  /** Freed once the frame in flight, which may still draw it, is over. */
  private retire({ built }: Shared): void {
    if (built !== null) this.ctx.arena.retire(built);
  }

  private definitionOf(assetId: AssetId): MaterialDef | undefined {
    return documentsOf(this.ctx.libraries, materialKind).get(assetId);
  }
}

/** Each world's shared materials, by what its systems are handed. */
const made = new WeakMap<SystemContext, SharedMaterials>();

/** Where what wears a material of the project takes it. */
export function materialsOf(ctx: SystemContext): SharedMaterials {
  return assertDefined(made.get(ctx), 'the "render3d.materials" drawing of this world');
}

export const materials = defineDrawing({
  id: fixedId('drawing', 'render3d.materials'),
  order: 10,
  create: (ctx) => {
    const shared = new SharedMaterials(ctx);
    made.set(ctx, shared);
    return shared;
  },
});
