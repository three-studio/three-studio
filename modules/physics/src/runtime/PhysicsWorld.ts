import {
  assertDefined,
  collectDescendants,
  entityWorldMatrixPath,
  findComponent,
  findComponents,
  hasComponent,
  isEntityId,
  type AssetId,
  type ComponentDoc,
  type EntityDoc,
  type EntityId,
  type Vec3,
  type SceneDoc,
} from '@three-studio/core';
import {
  bodyOf,
  colliderGeometry,
  conformPhysicsMaterial,
  createColliderShape,
  jointEnds,
  linkedPhysicsMaterial,
  type BodyType,
  type ColliderComponent,
  type ColliderShape,
  type JointComponent,
  type PhysicsMaterialDef,
  type CollisionLayer,
  type RigidBodyComponent,
} from '@three-studio/physics/core';
import type { Entity, QuatLike, SceneBinder, Vec3Like } from '@three-studio/runtime';
import { Euler, Matrix4, Quaternion, Vector3, type BufferGeometry, type Object3D } from 'three/webgpu';
import { Body, type Built, type Frame } from './body';
import { Joint } from './joint';
import { collectVertices, ownGeometries, sameGeometries } from './meshes';
import type {
  BodyHandle,
  CharacterController,
  CharacterSettings,
  JointHandle,
  PhysicsApi,
  QueryOptions,
  RaycastHit,
} from './PhysicsApi';
import { worldPose, type ParentPose } from './pose';
import {
  Solver,
  SolverBody,
  startSolver,
  type ColliderBuild,
  type PrimitiveShape,
  type QueryHit,
  type QueryScope,
  type SolverEnds,
  type SolverStats,
} from './rapier';
import type { DebugLines, PhysicsEvent } from './types';
import { IDENTITY, ZERO, isFiniteVec, unitQuat, unitVec } from './values';

const _worldPosition = new Vector3();
const _worldQuaternion = new Quaternion();
const _worldScale = new Vector3();
const _carrierPosition = new Vector3();
const _carrierQuaternion = new Quaternion();

/** A box's, a sphere's: no mesh behind it. */
const NO_GEOMETRIES: readonly BufferGeometry[] = [];

/** A carrier's colliders as the document has them now, and the entity whose body they ride. */
interface Ride {
  readonly carrierId: EntityId;
  readonly bodyId: EntityId;
  readonly components: readonly ColliderComponent[];
}

/** What a physics world is built from, and reads as it mounts what it is handed. */
export interface PhysicsSource {
  /** The document its components are in: a running world's own, read as they are mounted. */
  readonly scene: SceneDoc;
  /** The entities' objects, whose world poses its bodies are made at. */
  readonly objects: Pick<SceneBinder, 'getObject'>;
  /** The project's physics materials by asset id, which a collider linking one is built with. */
  readonly materials?: ReadonlyMap<AssetId, PhysicsMaterialDef>;
  /** The values an asset is played with in place of its file's, when given some (`World.setAssetValues`). */
  readonly assetValues?: (assetId: AssetId) => object | undefined;
  /** The entity with this record and this container, as a query names it (`handleOf`). */
  readonly handleOf: (record: EntityDoc, object: Object3D) => Entity;
}

/** What the project says of a physics world: its gravity, its collision layers, and the step the world's clock ticks it by. */
export interface PhysicsWorldSettings {
  readonly gravity: Readonly<Vec3>;
  readonly layers: readonly CollisionLayer[];
  /** Seconds per tick: the world's own `fixedStep`, so the two cannot step apart. */
  readonly fixedStep: number;
}

/**
 * Keeps a solver in step with the scene document.
 *
 * Bodies are built from the *bound* three.js objects rather than from the
 * document's local transforms, so entity nesting is handled for free: the
 * object already carries its resolved world matrix.
 *
 * Two faces. The lifecycle — `prepare`; `mount`, `patch` and `unmount` for each
 * Rigid Body, Collider and Joint as its world's document holds them, `settle`
 * and `redrawn` once a pass has handed them; `start`, `tick`, `writeBack`,
 * `dispose` — is the physics subsystem's alone. `PhysicsApi` is what behaviours
 * are handed, and nothing of the solver's crosses it.
 */
export class PhysicsWorld implements PhysicsApi {
  readonly gravity: Readonly<Vec3Like>;
  readonly layers: readonly Readonly<{ id: string; name: string }>[];
  /** Made by `prepare`, and gone at `dispose`: without it there is no body, and a query meets nothing. */
  private solver: Solver | null = null;
  private disposed = false;
  private readonly bodies = new Map<EntityId, Body>();
  /**
   * The bodies in the order they are drawn, parents first: `writeBack` writes
   * them in this order, and a child written before its parent was placed
   * against the pose its parent was about to leave, and drawn a frame of its
   * parent's motion off its own body. By depth, a body made later filed after
   * those as deep as it is.
   */
  private order: Body[] = [];
  /** A body was made shallower than the last of `order`, for `settle` to sort it once. */
  private unordered = false;
  /** The parent of the last body drawn, for its siblings after it. */
  private readonly under: ParentPose = { of: null, inverse: new Matrix4(), unturn: new Quaternion() };
  /** Each carrier's colliders, by the entity they were built from, in its table's order. */
  private readonly carried = new Map<EntityId, Built[]>();
  /** The entities a pass gave or took a Rigid Body or a Collider, for `settle` to bring their bodies in line. */
  private readonly touched = new Set<EntityId>();
  /** Joints a pass mounted, built at its `settle`, once their bodies are. */
  private arrivedJoints: { readonly entityId: EntityId; readonly component: JointComponent }[] = [];
  /** A body was made or taken away since the joints last found their ends. */
  private bodiesMoved = false;
  /** The project's physics materials by asset id. */
  private readonly materials: ReadonlyMap<AssetId, PhysicsMaterialDef>;
  /** The values an asset is played with in place of its file's, read as a collider linking it is built. */
  private readonly assetValues: (assetId: AssetId) => object | undefined;
  /** What touched when the world was built, for the first tick to hand out before its own. */
  private readonly atBuild: PhysicsEvent[] = [];
  /**
   * What the last tick heard, handed out until the next: one array for the
   * world's life, so a tick that hears nothing makes nothing.
   */
  private readonly heard: PhysicsEvent[] = [];
  /** What a joint with no Connected Body is held to; made by the first one. */
  private grounding: SolverBody | null = null;
  /**
   * Each entity's Joints, holding or not, in table order: the Inspector adds
   * one, a hand-edited file may hold two.
   */
  private readonly joints = new Map<EntityId, Joint[]>();
  /** The document mounted from, whose tree says which body a collider rides and which bodies a joint holds. */
  private readonly scene: SceneDoc;
  private readonly objects: Pick<SceneBinder, 'getObject'>;
  private readonly handleOf: PhysicsSource['handleOf'];
  /** Moves with each tick and each patch: the debug view read at a version holds until it moves. */
  private version = 0;
  private debug: { readonly version: number; readonly lines: DebugLines } | null = null;

  /**
   * The settings are required, and the world has no defaults of its own: they
   * were a second copy of the project's defaults, and the copy the editor's
   * Step read, so it advanced 1/60 whatever step the project had chosen.
   */
  constructor(
    private readonly settings: PhysicsWorldSettings,
    source: PhysicsSource,
  ) {
    const [x, y, z] = settings.gravity;
    this.gravity = Object.freeze({ x, y, z });
    // Without what each ignores, which is the matrix's business.
    this.layers = Object.freeze(settings.layers.map(({ id, name }) => Object.freeze({ id, name })));
    this.scene = source.scene;
    this.objects = source.objects;
    this.materials = source.materials ?? new Map();
    this.assetValues = source.assetValues ?? (() => undefined);
    this.handleOf = source.handleOf;
  }

  /** Starts the solver, before the first `mount`: a game without a body never asks, and starts no WebAssembly. */
  async prepare(): Promise<void> {
    await startSolver();
    // Stopped meanwhile: nobody would free a solver made now.
    if (this.disposed) return;
    const { layers, fixedStep } = this.settings;
    this.solver = new Solver({ gravity: this.gravity, layers, fixedStep });
  }

  /**
   * A Rigid Body, a Collider or a Joint arrived on an entity. What it changes
   * is built when the pass settles: by then every component of the pass is in
   * the document and every entity's object is placed, so a body is made where
   * its entity stands and carries what rides it.
   */
  mount(entityId: EntityId, component: ComponentDoc): void {
    if (component.type === 'joint') this.arrivedJoints.push({ entityId, component });
    else if (component.type === 'rigidbody' || component.type === 'collider') this.touched.add(entityId);
  }

  /**
   * One changed in place, and taken at once as if built with its new values: by
   * the way it was built, its handles, contacts and velocities kept, so that no
   * second way from the document to the solver can fall out of step with the
   * first. A tune in Play is one of these.
   *
   * Handed back as it is (`previous === next`) — a physics material it links
   * plays other values, an entity it names changed —, it is read again the same
   * way. A Joint only finds its ends again: built again, its motor went back to
   * its file's values whenever anything changed on its Connected Body's entity.
   */
  patch(entityId: EntityId, previous: ComponentDoc, next: ComponentDoc): void {
    switch (next.type) {
      case 'rigidbody':
        this.tuneBody(entityId, next);
        break;
      case 'collider': {
        const built = this.carried.get(entityId)?.find((each) => each.component.id === next.id);
        const body = built && this.bodies.get(built.collider.owner.body);
        if (!built || !body) return;
        this.tuneCollider(built, next, body);
        this.weighAgain(body);
        break;
      }
      case 'joint': {
        const joint = this.joints.get(entityId)?.find((each) => each.component.id === next.id);
        const ends = this.endsOf(entityId, next);
        if (previous === next) joint?.reEnd(ends);
        else joint?.remake(next, ends);
        break;
      }
      default:
        return;
    }
    // Shown at once, paused or not.
    this.version += 1;
  }

  /** One left: what it made goes when the pass settles; a Joint at once, holding nothing. */
  unmount(entityId: EntityId, component: ComponentDoc): void {
    if (component.type === 'rigidbody' || component.type === 'collider') {
      this.touched.add(entityId);
      return;
    }
    if (component.type !== 'joint') return;
    const held = this.joints.get(entityId);
    const at = held?.findIndex((joint) => joint.component.id === component.id) ?? -1;
    if (held === undefined || at < 0) return;
    held[at]?.remake(component, null);
    held.splice(at, 1);
    if (held.length === 0) this.joints.delete(entityId);
    this.version += 1;
  }

  /**
   * The bodies brought in line with what the pass touched, by the rule of
   * `bodyOf`: a collider rides the nearest Rigid Body up its tree, its own
   * included, and with none above it is level geometry, a fixed body of its
   * own entity.
   *
   * A carrier whose body changed, or whose colliders did, gives what left back
   * and builds what came on the body it rides now, its place on that body read
   * from where both stand now. A body is made when an entity first needs one,
   * at its object's world pose, and goes when it holds neither a Rigid Body nor
   * a collider; one whose Rigid Body came or went is of another kind, made
   * again with everything riding it and every carrier under its entity. A body
   * keeps its handle, its pose and its velocities while colliders join or leave
   * it: a falling player picking up something with a collider keeps its fall.
   *
   * What leaves is found whole, and given back at once: before anything is
   * built in its place, and once more for the bodies nothing needs any longer.
   * One at a time, each body walked every joint, the drawing order and the
   * solver's own colliders: ten thousand took most of a second.
   *
   * Each body whose colliders changed is weighed again and woken; the joints a
   * pass mounted are built, and every joint finds its ends again if a body came
   * or went.
   */
  settle(): void {
    if (this.touched.size === 0 && this.arrivedJoints.length === 0) return;
    const carriers = new Set<EntityId>();
    const gone = new Set<Body>();
    for (const entityId of this.touched) {
      carriers.add(entityId);
      const body = this.bodies.get(entityId);
      const rigidbody = this.scene.entities.has(entityId)
        ? findComponent(this.scene, entityId, 'rigidbody')
        : undefined;
      // The same Rigid Body, or none still: a patch took its values. Another
      // one makes a body of its own.
      if (rigidbody?.id === body?.rigidbody?.id) continue;
      // Down to the next body, and past it: a carrier riding another is built
      // again where it was, and the walk stays within the subtree.
      for (const below of collectDescendants(this.scene, entityId)) {
        if (this.carried.has(below) || hasComponent(this.scene, below, 'collider')) carriers.add(below);
      }
      if (!body) continue;
      gone.add(body);
      for (const { collider } of body.colliders) carriers.add(collider.owner.entity.id);
    }

    const rides = Array.from(carriers, (carrierId) => this.rideOf(carrierId));
    const reweigh = new Set<Body>();
    const left = new Set<Built>();
    for (const ride of rides) this.unload(ride, gone, left, reweigh);
    for (const body of reweigh) body.colliders = body.colliders.filter((built) => !left.has(built));
    this.takeOut(left, gone);

    for (const ride of rides) this.load(ride, reweigh);
    // A Rigid Body with no collider anywhere still makes its body, weighed by
    // its mass alone.
    for (const entityId of this.touched) {
      if (!this.scene.entities.has(entityId) || !hasComponent(this.scene, entityId, 'rigidbody')) continue;
      const body = this.bodyFor(entityId);
      if (body) reweigh.add(body);
    }

    const unneeded = new Set<Body>();
    for (const body of reweigh) {
      if (this.needed(body)) this.weighAgain(body);
      else unneeded.add(body);
    }
    this.takeOut([], unneeded);
    if (this.unordered) this.order.sort((a, b) => a.depth - b.depth);
    this.unordered = false;

    for (const { entityId, component } of this.arrivedJoints) this.makeJoint(entityId, component);
    this.arrivedJoints = [];
    if (this.bodiesMoved) {
      this.bodiesMoved = false;
      for (const [entityId, held] of this.joints) {
        for (const joint of held) joint.reEnd(this.endsOf(entityId, joint.component));
      }
    }
    this.touched.clear();
    this.version += 1;
  }

  /**
   * What these entities draw may have changed — a primitive given another size,
   * a model landed —, and a mesh Collider is built from it: read again when it
   * did, and only then, since that wakes its body, and one whose colour changes
   * at every frame would never sleep.
   */
  redrawn(entities: Iterable<EntityId>): void {
    for (const entityId of entities) {
      const carried = this.carried.get(entityId);
      if (carried === undefined) continue;
      for (const { collider, component, shape, geometries } of carried) {
        if (shape.kind !== 'mesh' || sameGeometries(ownGeometries(collider.owner.object), geometries)) continue;
        this.patch(entityId, component, component);
      }
    }
  }

  /**
   * Once the scene is built, so that queries see it before any tick: a script
   * placing itself on the ground in `onStart`, or asking at its first tick, met
   * nothing. Nothing moves, and what touches already, which no tick reports
   * again, the first tick hands out, after every `onStart`, when it was heard
   * before. A body made later is seen by queries from the next tick.
   */
  start(): void {
    this.solver?.refresh(this.atBuild);
  }

  /**
   * Advances the simulation by one fixed step: the world's, whose clock
   * decides how many a frame runs — a variable step would make a stack of
   * boxes settle differently on a 60 Hz and a 144 Hz display, and jump heights
   * frame-rate dependent.
   *
   * Run after whatever commands a kinematic body in the tick: it is given a
   * target, not an impulse, so a command given at display rate would overwrite
   * itself between ticks and lose most of the motion.
   *
   * Returns what started or stopped touching in it — the first tick also what
   * touched when the world was built —, once the tick's forces are dropped: a
   * force added by whoever hears it is felt in the next tick, and a kick at
   * once. The array is the world's, and holds the next tick's once it has run.
   */
  tick(): readonly PhysicsEvent[] {
    // After the behaviours, so a body follows where they put its entity this tick.
    for (let i = 0; i < this.order.length; i += 1) this.order[i]?.beforeTick();
    this.heard.length = 0;
    for (let i = 0; i < this.atBuild.length; i += 1) {
      const event = this.atBuild[i];
      if (event !== undefined) this.heard.push(event);
    }
    this.atBuild.length = 0;
    // Its last body gone and heard leaving, or none come yet, a world has nothing to step.
    if (this.solver === null || (this.bodies.size === 0 && !this.solver.owesExits)) return this.heard;
    this.solver.step(this.heard);
    this.version += 1;
    for (let i = 0; i < this.order.length; i += 1) this.order[i]?.afterTick();
    return this.heard;
  }

  /**
   * Draws the bodies onto their entities once the frame's ticks have run, in
   * their order: parents first.
   *
   * The step runs at the project's rate and the screen at its own. Drawn at its
   * last tick, a body stood still on every other frame at 120 Hz, and on three
   * frames out of four at a quarter of the time scale. A body that asks is
   * drawn between its last two ticks instead.
   *
   * @param alpha How far the world's clock has run into the next tick, below
   *   one: the world takes in no more time than the ticks it may run, and runs
   *   them.
   */
  writeBack(alpha: number): void {
    // Read again each frame, and once for a run of siblings: drawn first, a
    // parent is moved by nothing while its children are. Worked out for each, a
    // thousand falling cost 0.12 ms more a frame, of 0.76.
    this.under.of = null;
    for (let i = 0; i < this.order.length; i += 1) this.order[i]?.draw(alpha, this.under);
  }

  /**
   * The solver's debug view as of the last tick: read once per tick, and handed
   * again until the next, so a view drawn at the display's rate, or over a
   * paused game, reads it once. `null` before the solver has started.
   */
  debugLines(): DebugLines | null {
    if (this.solver !== null && this.debug?.version !== this.version) {
      this.debug = { version: this.version, lines: this.solver.debugLines() };
    }
    return this.debug?.lines ?? null;
  }

  /**
   * What the world holds, its own tables and the solver's: what a spawn adds and
   * its destroy gives back, for a test, a checkpoint or a probe to see balance.
   * `null` before the solver has started.
   */
  get stats(): (SolverStats & { readonly bodies: number; readonly joints: number }) | null {
    if (this.solver === null) return null;
    let joints = 0;
    for (const held of this.joints.values()) joints += held.length;
    return { bodies: this.bodies.size, joints, ...this.solver.stats };
  }

  /**
   * The ids below come from a behaviour, which holds them as text: each is read
   * as the id it has to be, and one that is none finds nothing.
   */
  body(entityId: string): BodyHandle | null {
    return isEntityId(entityId) ? (this.bodies.get(entityId) ?? null) : null;
  }

  /** The first Joint on the entity that holds: one tuned to hold nothing reads as none. */
  joint(entityId: string): JointHandle | null {
    if (!isEntityId(entityId)) return null;
    return this.joints.get(entityId)?.find((joint) => joint.holds) ?? null;
  }

  createCharacterController(
    entityId: string,
    settings: CharacterSettings,
  ): CharacterController | null {
    const body = isEntityId(entityId) ? this.bodies.get(entityId) : undefined;
    // One driver to a body: a second controller would set its target on every
    // tick too, and whichever moved it last would win, silently.
    if (!body?.collider || body.isCharacter) return null;
    body.becomeCharacter();
    return this.started.createCharacter(body, settings);
  }

  raycast(
    origin: Readonly<Vec3Like>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null {
    // Unit, so that a distance in or out is in metres.
    const unit = unitVec(direction);
    // A NaN fails every comparison, so `>= 0` refuses it too.
    if (!unit || !isFiniteVec(origin) || !(maxDistance >= 0)) return null;
    const hit = this.solver?.castRay(origin, unit, maxDistance, this.scope(options));
    return hit ? this.met(hit) : null;
  }

  sphereCast(
    origin: Readonly<Vec3Like>,
    radius: number,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null {
    if (!Number.isFinite(radius)) return null;
    return this.cast({ ...createColliderShape('sphere'), radius }, origin, IDENTITY, direction, maxDistance, options);
  }

  boxCast(
    origin: Readonly<Vec3Like>,
    size: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null {
    if (!isFiniteVec(size)) return null;
    const box: ColliderShape = { ...createColliderShape('box'), size: [size.x, size.y, size.z] };
    return this.cast(box, origin, rotation, direction, maxDistance, options);
  }

  capsuleCast(
    origin: Readonly<Vec3Like>,
    radius: number,
    height: number,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options?: QueryOptions,
  ): RaycastHit | null {
    if (!Number.isFinite(radius) || !Number.isFinite(height)) return null;
    const capsule = { ...createColliderShape('capsule'), radius, height };
    return this.cast(capsule, origin, rotation, direction, maxDistance, options);
  }

  overlapSphere(center: Readonly<Vec3Like>, radius: number, options?: QueryOptions): readonly Entity[] {
    if (!Number.isFinite(radius)) return [];
    return this.overlap({ ...createColliderShape('sphere'), radius }, center, IDENTITY, options);
  }

  overlapBox(
    center: Readonly<Vec3Like>,
    size: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike> = IDENTITY,
    options?: QueryOptions,
  ): readonly Entity[] {
    if (!isFiniteVec(size)) return [];
    const box: ColliderShape = { ...createColliderShape('box'), size: [size.x, size.y, size.z] };
    return this.overlap(box, center, rotation, options);
  }

  /** The solver, for what builds in it: nothing is mounted before it has started. */
  private get started(): Solver {
    return assertDefined(this.solver, 'the solver');
  }

  /** A Rigid Body patched on the body made from it. Level geometry has none, and takes none. */
  private tuneBody(entityId: EntityId, rigidbody: RigidBodyComponent): void {
    const body = this.bodies.get(entityId);
    if (!body?.rigidbody || body.rigidbody.id !== rigidbody.id) return;
    const moved = rigidbody.bodyType !== body.rigidbody.bodyType;
    body.tune(rigidbody);
    // Each collider is built for its body's type: Triangles on a Dynamic body
    // are their hull.
    if (moved) for (const built of body.colliders) this.tuneCollider(built, built.component, body);
    this.weighAgain(body);
  }

  /**
   * A built collider given a Collider's values, its handle kept.
   *
   * A mesh's shape is built again only when the way it is built on its body, or
   * what its entity draws, moved: it is built from those vertices, which a
   * friction slider must not pay at every step of a drag.
   *
   * Nor while its entity draws nothing, its model being loaded again: it stands
   * as it was last built until there is something to build it from. A floor was
   * a box 2 cm across meanwhile, and what rested on it fell. So a script that
   * takes a model away takes its Collider too to clear the way, as in Unity.
   */
  private tuneCollider(built: Built, component: ColliderComponent, body: Body): void {
    const { object } = built.collider.owner;
    const build = this.describe(component, object, built.scale, built.frame, body);
    const { shape } = build;
    const drawn = shape.kind === 'mesh' ? ownGeometries(object) : NO_GEOMETRIES;
    const keeps =
      shape.kind === 'mesh' &&
      built.shape.kind === 'mesh' &&
      (drawn.length === 0 || (shape.build === built.shape.build && sameGeometries(drawn, built.geometries)));
    built.collider.tune(build, keeps);
    built.component = component;
    built.geometries = drawn;
    if (!keeps) built.shape = shape;
  }

  /** A body weighed again — a sensor weighs nothing, and a shape changes each collider's share — and woken. */
  private weighAgain(body: Body): void {
    if (body.rigidbody) body.weigh(body.colliders.map(({ collider }) => collider), body.rigidbody.mass);
    body.wake();
  }

  /**
   * The two bodies a joint holds, as they were made, by the rule the world's
   * warnings read; `null` when it holds nothing — an end not made yet, or gone,
   * until a pass gives it one.
   */
  private endsOf(entityId: EntityId, joint: JointComponent): SolverEnds | null {
    const ends = jointEnds(this.scene, entityId, joint);
    if (!ends.holds) return null;
    const own = this.bodies.get(ends.own);
    const other = ends.other === null ? this.ground() : this.bodies.get(ends.other);
    return own && other ? { other, own } : null;
  }

  /**
   * The world a joint with no Connected Body is held to: one fixed body at the
   * origin, with no collider. No entity owns it, so `body()` never answers
   * with it.
   */
  private ground(): SolverBody {
    this.grounding ??= new SolverBody(this.started, null, ZERO, IDENTITY);
    return this.grounding;
  }

  /**
   * The body `entityId` sits on, made at its object's world pose when it has
   * none yet: of its Rigid Body's kind, or fixed for level geometry. Filed in
   * the drawing order after the bodies as deep as it is.
   */
  private bodyFor(entityId: EntityId): Body | null {
    const existing = this.bodies.get(entityId);
    if (existing) return existing;
    const object = this.objects.getObject(entityId);
    if (!object) return null;

    const rigidbody = findComponent(this.scene, entityId, 'rigidbody') ?? null;
    worldPose(object, _worldPosition, _worldQuaternion, _worldScale);
    const at = { position: _worldPosition, quaternion: _worldQuaternion };
    const depth = entityWorldMatrixPath(this.scene, entityId).length;
    const body = new Body(this.started, rigidbody, at, entityId, object, depth);
    this.bodies.set(entityId, body);
    if ((this.order.at(-1)?.depth ?? 0) > body.depth) this.unordered = true;
    this.order.push(body);
    this.bodiesMoved = true;
    return body;
  }

  /** What a carrier's colliders are built from now, none once it is gone, and the entity whose body they ride. */
  private rideOf(carrierId: EntityId): Ride {
    const components = this.scene.entities.has(carrierId) ? findComponents(this.scene, carrierId, 'collider') : [];
    const bodyId = components.length === 0 ? carrierId : (bodyOf(this.scene, carrierId) ?? carrierId);
    return { carrierId, bodyId, components };
  }

  /**
   * A carrier's colliders that leave, into `left`: their Collider is gone, or
   * the body they ride is, or their carrier rides another now. The bodies that
   * stay without them go into `reweigh`.
   */
  private unload(
    { carrierId, bodyId, components }: Ride,
    gone: ReadonlySet<Body>,
    left: Set<Built>,
    reweigh: Set<Body>,
  ): void {
    const kept: Built[] = [];
    for (const built of this.carried.get(carrierId) ?? []) {
      const body = this.bodies.get(built.collider.owner.body);
      const stays = body !== undefined && !gone.has(body);
      if (stays && body.entityId === bodyId && components.some(({ id }) => id === built.component.id)) {
        kept.push(built);
        continue;
      }
      left.add(built);
      if (stays) reweigh.add(body);
    }
    if (kept.length > 0) this.carried.set(carrierId, kept);
    else this.carried.delete(carrierId);
  }

  /** A carrier's colliders that came, built on the body it rides now, which goes into `reweigh`. */
  private load({ carrierId, bodyId, components }: Ride, reweigh: Set<Body>): void {
    const body = components.length === 0 ? null : this.bodyFor(bodyId);
    if (!body) return;
    const carried = this.carried.get(carrierId) ?? [];
    for (const component of components) {
      if (carried.some((built) => built.component.id === component.id)) continue;
      const built = this.buildCollider(carrierId, component, body);
      if (built) carried.push(built);
    }
    if (carried.length > 0) this.carried.set(carrierId, carried);
    reweigh.add(body);
  }

  /**
   * A collider on `body`, at its carrier's place on it and its carrier's world
   * scale, both read from where the two stand now: the carrier's own pose on its
   * own body, q_B⁻¹ · q_C at q_B⁻¹ · (p_C − p_B) on another's.
   */
  private buildCollider(carrierId: EntityId, component: ColliderComponent, body: Body): Built | null {
    const entity = this.scene.entities.get(carrierId);
    const carrier = this.objects.getObject(carrierId);
    if (!entity || !carrier) return null;
    worldPose(body.object, _worldPosition, _worldQuaternion, _worldScale);
    const frame: Frame = { position: new Vector3(), quaternion: new Quaternion() };
    const scale = _worldScale.clone();
    if (carrier !== body.object) {
      worldPose(carrier, _carrierPosition, _carrierQuaternion, scale);
      frame.quaternion.copy(_worldQuaternion).invert();
      frame.position.copy(_carrierPosition).sub(_worldPosition).applyQuaternion(frame.quaternion);
      frame.quaternion.multiply(_carrierQuaternion);
    }

    const build = this.describe(component, carrier, scale, frame, body);
    const collider = this.started.createCollider(body, { entity, object: carrier, body: body.entityId }, build);
    const { shape } = build;
    const geometries = shape.kind === 'mesh' ? ownGeometries(carrier) : NO_GEOMETRIES;
    const built: Built = { collider, component, shape, geometries, scale, frame };
    body.colliders.push(built);
    return built;
  }

  /**
   * A collider as the solver takes it, which the build makes and a tune reads:
   * built at its entity's world scale by the rules core's `colliderGeometry`
   * writes down for the type of the body it rides; set off and turned on that
   * body by its own centre and rotation, carried through its entity's frame on
   * it; with its material's values and its layer.
   */
  private describe(
    collider: ColliderComponent,
    object: Object3D,
    scale: Vector3,
    frame: Frame,
    body: Body,
  ): ColliderBuild {
    const bodyType: BodyType = body.rigidbody?.bodyType ?? 'fixed';
    const { shape, position, rotation } = colliderGeometry(collider.shape, [scale.x, scale.y, scale.z], bodyType);
    return {
      shape,
      position: new Vector3(...position).applyQuaternion(frame.quaternion).add(frame.position),
      // three's Euler XYZ, which is the order `colliderGeometry` turns its axes in.
      rotation: new Quaternion().setFromEuler(new Euler(...rotation)).premultiply(frame.quaternion),
      material: this.materialOf(collider),
      layer: collider.layer,
      isSensor: collider.isSensor,
      vertices: () => (shape.kind === 'mesh' ? collectVertices(object, shape.scale) : null),
    };
  }

  /** Whether its entity still needs it: one with a Rigid Body, or one carrying colliders. */
  private needed(body: Body): boolean {
    return (
      this.scene.entities.has(body.entityId) &&
      (body.colliders.length > 0 || hasComponent(this.scene, body.entityId, 'rigidbody'))
    );
  }

  /** These given back to the solver, whose next step still names whose the colliders were. */
  private takeOut(colliders: Iterable<Built>, bodies: ReadonlySet<Body>): void {
    if (bodies.size > 0) {
      // Their joints let go first, as the solver asks.
      for (const held of this.joints.values()) {
        for (const joint of held) if (joint.holdsOneOf(bodies)) joint.remake(joint.component, null);
      }
      for (const { entityId } of bodies) this.bodies.delete(entityId);
      this.order = this.order.filter((body) => !bodies.has(body));
      this.bodiesMoved = true;
    }
    this.started.remove(Array.from(colliders, ({ collider }) => collider), [...bodies]);
  }

  /**
   * A Joint, read against its entity's world pose and scale now, between the
   * bodies it holds now, or holding nothing until a pass gives it ends.
   */
  private makeJoint(entityId: EntityId, component: JointComponent): void {
    const object = this.objects.getObject(entityId);
    if (!object || !this.scene.entities.has(entityId)) return;
    worldPose(object, _worldPosition, _worldQuaternion, _worldScale);
    const placed = {
      position: _worldPosition.clone(),
      quaternion: _worldQuaternion.clone(),
      scale: _worldScale.clone(),
    };
    const joint = new Joint(this.started, component, placed, this.endsOf(entityId, component));
    const held = this.joints.get(entityId);
    if (held) held.push(joint);
    else this.joints.set(entityId, [joint]);
  }

  dispose(): void {
    this.disposed = true;
    this.bodies.clear();
    this.order.length = 0;
    this.carried.clear();
    this.joints.clear();
    this.touched.clear();
    this.solver?.dispose();
    this.solver = null;
  }

  /**
   * What a query sees: the colliders on the layers it asks for, by each
   * collider's own layer, as Unity's and Godot's do, whatever the matrix says;
   * sensors only when it asks, so that a ray of sight passes through a trigger
   * zone; never the body it is told to leave out.
   *
   * Nor a collider whose entity was destroyed since the last pass, which takes
   * its colliders: it is gone for whoever asks, here as from
   * `this.world.entity`.
   */
  private scope(options: QueryOptions | undefined): QueryScope {
    const exclude = options?.exclude;
    return {
      exclude: (exclude !== undefined && isEntityId(exclude) && this.bodies.get(exclude)) || null,
      sensors: options?.sensors ?? false,
      layers: options?.layers,
      sees: ({ entity }) => this.scene.entities.get(entity.id) === entity,
    };
  }

  /** What a query met, as whoever asked is handed it: by its entity. */
  private met({ owner, ...hit }: QueryHit): RaycastHit {
    return { entity: this.handleOf(owner.entity, owner.object), ...hit };
  }

  /** The nearest collider a shape meets, swept from `origin` along `direction`. */
  private cast(
    shape: ColliderShape,
    origin: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    direction: Readonly<Vec3Like>,
    maxDistance: number,
    options: QueryOptions | undefined,
  ): RaycastHit | null {
    const turn = unitQuat(rotation);
    // Unit, for metres, as a ray's.
    const unit = unitVec(direction);
    const swept = queryShape(shape);
    if (!turn || !unit || !swept || !isFiniteVec(origin) || !(maxDistance >= 0)) return null;
    const hit = this.solver?.castShape(swept, origin, turn, unit, maxDistance, this.scope(options));
    return hit ? this.met(hit) : null;
  }

  /** The entities whose colliders a shape holds or touches, each once. */
  private overlap(
    shape: ColliderShape,
    center: Readonly<Vec3Like>,
    rotation: Readonly<QuatLike>,
    options: QueryOptions | undefined,
  ): readonly Entity[] {
    const turn = unitQuat(rotation);
    const held = queryShape(shape);
    if (!turn || !held || !isFiniteVec(center)) return [];
    // An entity's two colliders in it are one entity.
    const owners = this.solver?.overlap(held, center, turn, this.scope(options)) ?? [];
    return [...new Set(owners.map(({ entity, object }) => this.handleOf(entity, object)))];
  }

  /**
   * The physics material a collider is built with: the one it links, as the
   * running world plays it (`World.setAssetValues`) or as its file holds it, or
   * the collider's own values where the project cannot answer the link, as an
   * unlinked collider plays them; the world says so.
   */
  private materialOf(collider: ColliderComponent): PhysicsMaterialDef {
    const linked = linkedPhysicsMaterial(collider.materialId, this.materials);
    if (linked === null || collider.materialId === null) return collider.material;
    const played = this.assetValues(collider.materialId);
    return played === undefined ? linked : conformPhysicsMaterial(played);
  }
}

/**
 * A query's shape, measured as a Collider is: through `colliderGeometry`, at
 * scale 1, so a box reads its full size and a capsule its height from end to
 * end, as the Collider pane shows them — and a capsule shorter than it is wide
 * is the sphere a collider would be. `null` for a mesh, which a query has none
 * of.
 */
function queryShape(shape: ColliderShape): PrimitiveShape | null {
  const { shape: built } = colliderGeometry(shape, [1, 1, 1], undefined);
  return built.kind === 'mesh' ? null : built;
}
