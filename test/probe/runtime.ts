import {
  checked,
  checks,
  combineDisposables,
  assertDefined,
  decodeJson,
  documentsOf,
  fixedId,
  idMapOf,
  isAssetId,
  recordDecoder,
  unwrap,
  type AssetId,
  type Disposable,
  type EntityId,
} from '@three-studio/core';
import {
  ComponentSystem,
  ENTITY_ID_KEY,
  defineAssetLoader,
  defineDrawing,
  defineSystem,
  isVisibleInHierarchy,
  type AssetHold,
  type Backdrop,
  type BehaviourDefinition,
  type BundleLoaderDefinition,
  type ComponentBehaviour,
  type Drawing,
  type RuntimeRegistries,
  type SlotClaim,
  type SystemContext,
  type SystemHandle,
  type World,
} from '@three-studio/runtime';
import { Color, FogExp2, Mesh, MeshBasicNodeMaterial, Object3D, RingGeometry, SphereGeometry, type Fog, type Intersection } from 'three/webgpu';
// Its own core part, as a module imports `@three-studio/<id>/core`.
import {
  probeBuoyType,
  probeCueKind,
  probeDuskType,
  probeNoteKind,
  probeSignType,
  probeTapeKind,
  type ProbeBuoy,
  type ProbeDusk,
  type ProbeSign,
} from './core';

/*
 * The probe's runtime part, as a module writes it: how its files load, what its
 * components draw and do in a world, and what it draws beside them, against the
 * runtime's entry point alone.
 */

/** The text of the file at `url`. */
export async function textAt(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

/** A tape's text, read once for all the signs that name it. */
export const tapeLoader = defineAssetLoader<string>({
  id: probeTapeKind.id,
  load: ({ url }) => textAt(url),
  bytes: (text) => text.length * 2,
});

/** What every cue of a game says: what its kind's one file gives, told by this class where a sign reads it. */
export class CueSheet {
  constructor(readonly says: ReadonlyMap<AssetId, string>) {}
}

const decodeCues = recordDecoder(checks.assetId, checked(checks.string));

const cueLoader: BundleLoaderDefinition = {
  id: probeCueKind.id,
  async load(url) {
    const file = unwrap(decodeJson(await textAt(url)), url);
    return new CueSheet(idMapOf(unwrap(decodeCues(file, []), url), isAssetId));
  },
};

/** What this cue says in this world, or `null` for none and for one its game was not handed. */
function cueIn(world: World, cue: AssetId | null): string | null {
  const sheet = world.bundles.get(probeCueKind.id);
  return cue !== null && sheet instanceof CueSheet ? (sheet.says.get(cue) ?? null) : null;
}

/** A sign on its entity: it turns, and says its cue, or its tape, or its note's, once that is read. */
class Sign implements ComponentBehaviour {
  private readonly tape: AssetHold<string> | null;

  constructor(
    sign: ProbeSign,
    private readonly object: Object3D,
    world: World,
  ) {
    object.userData['says'] = cueIn(world, sign.cueId);
    const note = sign.noteId === null ? undefined : documentsOf(world.libraries, probeNoteKind).get(sign.noteId);
    const tape = sign.tapeId ?? note?.tapeId ?? null;
    this.tape = tape === null ? null : world.options.assets.hold(tapeLoader, tape);
    void this.tape?.value.then((text) => void (object.userData['says'] = text));
  }

  update(delta: number): void {
    this.object.rotation.y += delta;
  }

  dispose(): void {
    this.tape?.dispose();
  }
}

const signBehaviour: BehaviourDefinition = {
  id: probeSignType.id,
  // After the player (30) and before the scripts (40), though it registers after both.
  order: 35,
  create: ({ component, object }, world) => (component.type === 'probeSign' ? new Sign(component, object, world) : null),
};

/** What a buoy draws, and the fog it brings while it brings one. */
interface BuoyHandle extends SystemHandle {
  readonly ball: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  readonly fog: SlotClaim<Fog | FogExp2> | null;
}

class BuoySystem extends ComponentSystem<ProbeBuoy, BuoyHandle> {
  mount(entityId: EntityId, { color, haze }: ProbeBuoy, ctx: SystemContext): BuoyHandle {
    const ball = new Mesh(new SphereGeometry(0.5, 8, 4), new MeshBasicNodeMaterial({ color }));
    ball.userData[ENTITY_ID_KEY] = entityId;
    wavesOf(ctx).add(ball);
    const fog = haze === 0 ? null : ctx.slots.fog.claim(ball, new FogExp2(color, haze));
    return { objects: [ball], ball, fog };
  }

  patch(): 'remount' {
    return 'remount';
  }

  unmount({ ball, fog }: BuoyHandle, ctx: SystemContext): void {
    wavesOf(ctx).delete(ball);
    fog?.dispose();
    ctx.arena.retire(ball.geometry);
    ctx.arena.retire(ball.material);
  }
}

/** A ring on the ground under each buoy, wherever it is drawn: no entity's, and a click on one is on its buoy. */
class Waves implements Drawing {
  private readonly rings = new Map<Object3D, Mesh>();
  private readonly shape = new RingGeometry(0.6, 0.8).rotateX(-Math.PI / 2);
  private readonly look = new MeshBasicNodeMaterial();

  constructor(private readonly ctx: SystemContext) {}

  add(ball: Object3D): void {
    const ring = new Mesh(this.shape, this.look);
    ring.name = 'Probe wave';
    this.rings.set(ball, ring);
    this.ctx.root.add(ring);
  }

  delete(ball: Object3D): void {
    this.rings.get(ball)?.removeFromParent();
    this.rings.delete(ball);
  }

  /** After the world was walked: each ball is where it will be drawn, and a ring moved now is composed now. */
  renderPrep(): void {
    for (const [ball, ring] of this.rings) {
      ring.visible = isVisibleInHierarchy(ball);
      ring.position.setFromMatrixPosition(ball.matrixWorld).setY(0);
      ring.updateMatrixWorld();
    }
  }

  objectAt({ object }: Intersection): Object3D | undefined {
    return [...this.rings].find(([, ring]) => ring === object)?.[0];
  }

  dispose(): void {
    for (const ball of [...this.rings.keys()]) this.delete(ball);
    this.shape.dispose();
    this.look.dispose();
  }
}

interface DuskHandle extends SystemHandle {
  readonly claim: SlotClaim<Backdrop>;
}

/** A colour behind the scene. What hangs from its entity is told while it is the one drawn. */
class DuskSystem extends ComponentSystem<ProbeDusk, DuskHandle> {
  mount(_entityId: EntityId, { color }: ProbeDusk, ctx: SystemContext): DuskHandle {
    const at = new Object3D();
    const claim = ctx.slots.background.claim(at, { shown: new Color(color) }, (drawn) => void (at.userData['behind'] = drawn));
    return { objects: [at], claim };
  }

  patch(): 'remount' {
    return 'remount';
  }

  unmount({ claim }: DuskHandle): void {
    claim.dispose();
  }
}

/** Each world's waves, by what its systems are handed. */
const made = new WeakMap<SystemContext, Waves>();

const wavesOf = (ctx: SystemContext): Waves => assertDefined(made.get(ctx), 'the probe\'s waves of this world');

const waves = defineDrawing({
  id: fixedId('drawing', 'probe.waves'),
  order: 100,
  create: (ctx) => {
    const drawn = new Waves(ctx);
    made.set(ctx, drawn);
    return drawn;
  },
});

export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.systems.register(defineSystem(probeBuoyType.id, () => new BuoySystem())),
    registries.systems.register(defineSystem(probeDuskType.id, () => new DuskSystem())),
    registries.drawings.register(waves),
    registries.assetLoaders.register(tapeLoader),
    registries.bundleLoaders.register(cueLoader),
    registries.behaviours.register(signBehaviour),
  ]);
}
