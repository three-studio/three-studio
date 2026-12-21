import {
  collectSceneAssets,
  expandPrefabs,
  scenesLoading,
  scenesPersistent,
  type AssetId,
  type Disposable,
  type MaterialDef,
  type PrefabDoc,
  type SceneDoc,
  type SceneId,
} from '@three-studio/core';
import type { Object3D } from 'three/webgpu';
import type { PreloadHold } from '../assets/AssetCache';
import { AudioClipCache } from '../audio/AudioClipCache';
import type { SceneApi, SceneLoadHandle, SceneLoadOptions } from '../sceneApi';
import type { LoadedScene } from '../world/scenes';
import { World, type WorldOptions } from '../world/World';

/**
 * A game: one world for the whole of it, into which its scenes load, start and
 * go.
 *
 * A game is a sequence of scenes — a splash, a menu, a first level, a second —
 * and the interesting part is what happens between two of them. The world
 * builds a scene hidden and starts it; this decides when.
 *
 * Loading and showing are deliberately separate, which is the one thing Unity,
 * Unreal and Godot all agree on. Unity stalls `LoadSceneAsync` at 0.9 until
 * `allowSceneActivation`; Unreal loads a streaming level with
 * `bMakeVisibleAfterLoad` off. Both exist for the same reason: "ready" and
 * "showing" are different moments, and a game that cannot tell them apart
 * cannot put a Press Start between them.
 *
 * One world rather than one per scene: its subsystems — physics, audio, input,
 * the scripts' façade — outlive every scene, so a switch makes no Rapier world
 * and a scene being built is mounted by nothing until it starts. One scene is
 * active, and a switch replaces it; any number are additive, loaded beside it
 * and left by a switch until they are unloaded: what must outlive a switch —
 * a score, a music manager — lives in one of them, or in `data`. The project's
 * persistent scenes (`scenes.persistent`) are additive scenes the game loads
 * itself, at its start: read here, Play, a device and a build agree on them by
 * construction.
 */

export interface SceneSource {
  /** Reads a scene document by its id, or by the name a script holds. */
  read(scene: string): Promise<SceneDoc>;
}

/**
 * What a frame gives the build of a scene behind the loading scene, in
 * milliseconds: with the loading scene's own frame, it fits a frame at 60 Hz,
 * so the spinner keeps turning while the next level builds.
 */
const BUILD_BUDGET_MS = 12;

/**
 * What a game is drawn on: a `RenderHost` is one, structural so a test can
 * fake it as it fakes a `SceneSource`.
 */
export interface GameView {
  /** Lays this world's screen layers over the view; `null` takes them off. */
  show(world: World | null): void;
  /** Builds ahead what drawing a built, hidden scene root takes. */
  compile(root: Object3D): Promise<void>;
}

/** Everything a game's scenes need, other than the documents themselves. */
export interface GameOptions extends Omit<WorldOptions, 'document' | 'audioCache'> {
  readonly source: SceneSource;
  /** Shown the world as soon as it is made, so a layer the entry adds as it starts is in the document already. */
  readonly view?: GameView;
}

/** A switch in flight, as a script and a host hold it. */
export interface SceneLoad extends SceneLoadHandle {
  readonly cancelled: boolean;
}

/** The library of a game handed no prefabs. */
const NO_PREFABS: ReadonlyMap<AssetId, PrefabDoc> = new Map();

/** The material table of a game handed none. */
const NO_MATERIALS: ReadonlyMap<AssetId, MaterialDef> = new Map();

export class Game implements Disposable {
  /** Fired each time the active scene changes, the loading scene included, for a host to follow. */
  onSceneChanged: ((asked: string, world: World) => void) | null = null;
  /** Held across every switch, gone with the game: every scene's scripts read and write the same one. */
  readonly data = new Map<string, unknown>();

  private made: World | null = null;
  private asked: string | null = null;
  private pending: Switch | null = null;
  /** The loading scene coming up, which a second switch waits for rather than loading it again. */
  private loadingUp: Promise<void> | null = null;
  /** A switch's target loaded at once and not started yet: a later switch takes it down. */
  private arriving: LoadedScene | null = null;
  /** The additive scenes, loading or started, each by the name it was asked by. */
  private readonly additive: Switch[] = [];
  /**
   * Moves with every activation and with `dispose`: an activation that finds it
   * moved after an await was replaced, and goes no further.
   */
  private switches = 0;
  private disposed = false;

  /**
   * Decoded clips, kept across scenes: a footstep the last level used is still
   * decoded when the next one asks for it. It has a byte budget and evicts what
   * nothing holds, so it cannot grow into every sound of every level visited.
   */
  private readonly clips: AudioClipCache | null;
  /**
   * Shown while a switch's target builds, by id (`scenes.loading`); `null`
   * switches straight over. Put up in place of the scene left, and the target
   * builds behind it. That is the original Unity arrangement — the one from
   * before additive loading — and it works because a loading scene is small
   * enough that its own load is not worth showing anything for.
   */
  private readonly loadingScene: SceneId | null;
  /** Loaded beside the entry at the start, each once, in the project's order, and kept as additive scenes. */
  private readonly persistent: readonly SceneId[];

  constructor(private readonly options: GameOptions) {
    this.persistent = [...new Set(options.settings.get(scenesPersistent))];
    const loading = options.settings.get(scenesLoading);
    // A persistent scene is up already, beside every level: put up again in
    // place of the scene left, it would be loaded twice. The list wins, and
    // switches go straight to their scene; `start` says so.
    this.loadingScene = loading !== null && this.persistent.includes(loading) ? null : loading;
    this.clips =
      options.audioContext === undefined ? null : new AudioClipCache(options.audioContext, options.assets.resolver);
  }

  /** The game's one world, from `start` until `dispose`. */
  get world(): World | null {
    return this.made;
  }

  /** The active scene, by the name it was asked by: what a switch replaces. */
  get current(): string | null {
    return this.asked;
  }

  /**
   * Makes the world, then starts `scene`, a document in hand, as the first
   * active scene, the project's persistent scenes started before it.
   *
   * The editor's Play does this: what it runs is the scene being edited, which
   * has unsaved changes and is not what is on disk. Every switch after it goes
   * through `load`.
   */
  async start(asked: string, scene: SceneDoc): Promise<void> {
    if (this.disposed || this.made !== null) return;
    // Asked for before the world is made, which Rapier's start makes slow: a
    // scene's models used to load through it, and asked for after, a model
    // waited for both. The persistent scenes are read and held from here too.
    const holds = this.hold(scene);
    // The entry listed is loaded once, as the active scene: a scene is loaded
    // once into a world, and the entry is the one a switch replaces.
    const reads = Promise.all(this.persistent.filter((id) => id !== scene.id).map((id) => this.readPersistent(id)));
    let world: World;
    try {
      world = await World.play({ ...this.options, audioCache: this.clips ?? undefined });
    } catch (cause) {
      release(holds);
      void reads.then(releaseReads);
      throw cause;
    }
    // Stopped while the world was made: `dispose` found nothing to take down,
    // and a world handed to a game nobody holds kept its `Input` listening on
    // the canvas — a stopped game still grabbing the mouse.
    if (this.disposed) {
      release(holds);
      void reads.then(releaseReads);
      world.dispose();
      return;
    }
    this.made = world;
    // Before the entry starts: the touch sticks a player controller summons
    // as it starts measure their zone, which must be in the document by then.
    this.options.view?.show(world);
    // Loaded first, so that it wins a conflict: a persistent scene sharing an
    // entity id with it is the one refused, and the game still starts.
    const entry = world.loadScene(this.expand(scene), { holds, scenes: this.apiFor(asked) });
    const read = await reads;
    // Stopped meanwhile: the world, and the entry with it, are gone already.
    if (this.disposed) {
      releaseReads(read);
      return;
    }
    const kept = this.loadPersistent(world, scene, read);
    await Promise.all([entry.ready, landed(holds), ...kept.map(({ ready }) => ready)]);
    if (this.disposed) return;
    // Every behaviour of a persistent scene has run `onAwake` and `onStart`
    // before the entry's first `onAwake`: what a level looks for in `data`, or
    // by id, is there. None is active yet, so their starts say nothing of the
    // world; the entry's says it for all of them.
    for (const load of kept) {
      if (load.scene === null) continue;
      world.startScene(load.scene);
      load.activated = true;
      this.additive.push(load);
    }
    this.show(world, asked, entry);
  }

  /** A persistent scene read and expanded, and what it names held; or why it could not be. */
  private async readPersistent(id: SceneId): Promise<PersistentRead> {
    try {
      const read = await this.options.source.read(id);
      const document = this.expand(read);
      return { id, document, holds: this.hold(read) };
    } catch (cause) {
      return { id, document: null, cause };
    }
  }

  /**
   * Loads each persistent scene read, in order, at once — nothing is drawn yet
   * — after the entry, and hands back a load per scene the world took, ready
   * once built and landed. One that could not be read, or that the world
   * refuses, is said, and the game starts without it: a missing HUD is no
   * reason to keep the level from starting.
   */
  private loadPersistent(world: World, entry: SceneDoc, reads: readonly PersistentRead[]): Switch[] {
    if (this.persistent.includes(entry.id)) {
      world.warn(`Scene "${entry.name}" is persistent and the entry: it runs as the active scene, and the first switch replaces it.`);
    }
    const loading = this.options.settings.get(scenesLoading);
    if (loading !== null && this.loadingScene === null) {
      const name = loading === entry.id ? entry.name : (reads.find(({ id }) => id === loading)?.document?.name ?? loading);
      world.warn(`Scene "${name}" is persistent, so it is not shown as the loading scene: switches go straight to their scene.`);
    }
    const kept: Switch[] = [];
    for (const read of reads) {
      if (read.document === null) {
        world.warn(`The persistent scene "${read.id}" could not be read: ${read.cause instanceof Error ? read.cause.message : String(read.cause)}`);
        continue;
      }
      const scene = world.loadScene(read.document, { holds: read.holds, scenes: this.apiFor(read.id) });
      // Refused — the world said why, and gave its holds back.
      if (scene.unloaded) continue;
      const load = new Switch(read.id, (next) => this.activateAdditive(next), (next) => this.cancelAdditive(next));
      load.scene = scene;
      void Promise.all([scene.ready, landed(read.holds)]).then(
        () => load.settle(),
        (cause: unknown) => load.fail(cause),
      );
      kept.push(load);
    }
    return kept;
  }

  /**
   * Starts fetching a scene. Returns at once; the work is in the handle.
   *
   * A second switch replaces the first: pressing two level buttons in a row
   * should land on the second, not race to whichever finished. An additive
   * load replaces nothing, and a scene loaded or loading additively hands back
   * its handle: a scene is loaded once into a world.
   */
  load(scene: string, options?: SceneLoadOptions): SceneLoad {
    // Read where a script's value enters: anything but `true` is a switch.
    if (options?.additive === true) return this.loadAdditive(scene);
    this.pending?.cancel();
    const next = new Switch(scene, (load) => this.activate(load), (load) => this.cancel(load));
    this.pending = next;
    void this.prepare(next);
    return next;
  }

  /** Loads and shows in one step, for a script that has nothing to display meanwhile. */
  async go(scene: string): Promise<void> {
    await this.load(scene).activate();
  }

  /**
   * Unloads an additive scene, by the name it was asked by, its id or its
   * name, once the frame a script asks in is over. The active one is refused
   * and said: a switch replaces it. A scene not loaded resolves at once.
   */
  async unload(scene: string): Promise<void> {
    await Promise.resolve();
    const world = this.made;
    if (world === null) return;
    const active = world.activeScene;
    if (active !== null && (scene === this.asked || isScene(active, scene))) {
      world.warn(`The active scene "${active.name}" cannot be unloaded: a switch replaces it.`);
      return;
    }
    const found = this.additive.find((load) => load.path === scene || (load.scene !== null && isScene(load.scene, scene)));
    if (found === undefined) return;
    if (!found.activated) {
      found.cancel();
      return;
    }
    this.additive.splice(this.additive.indexOf(found), 1);
    if (found.scene !== null) world.unloadScene(found.scene);
  }

  /** One frame of the world: its scenes playing, and those building behind them. */
  update(delta: number): void {
    this.made?.frame(delta);
  }

  /**
   * An asset's settings applied, the asset cache having forgotten it: its
   * decoded clip forgotten too — a sound's gain or mono is baked into it —,
   * then each loaded scene's components naming it mounted again at the next
   * pass (`World.reloadAsset`). Voices already playing finish with the old one.
   */
  reloadAsset(assetId: AssetId): void {
    this.clips?.invalidate(assetId);
    this.made?.reloadAsset(assetId);
  }

  /** What the world was asked since its last frame, taken without one: a paused host's. */
  reconcile(): void {
    this.made?.reconcile();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.switches += 1;
    this.pending?.cancel();
    this.pending = null;
    for (const load of [...this.additive]) load.cancel();
    this.additive.length = 0;
    this.data.clear();
    if (this.made !== null) this.options.view?.show(null);
    // Gives back what each of its scenes holds.
    this.made?.dispose();
    this.made = null;
    this.asked = null;
    this.arriving = null;
    this.clips?.clear();
  }

  /**
   * Reads the target and holds what it names; puts the loading scene up when
   * there is one to put up, and builds the target behind it. `ready` once the
   * target's holds have landed and, behind the loading scene, it is built.
   */
  private async prepare(next: Switch): Promise<void> {
    try {
      const read = await this.options.source.read(next.path);
      if (next.cancelled || this.disposed) return;
      const document = this.expand(read);
      // Before the loading scene goes up, which takes the active scene down: a
      // target the scenes that stay refuse — one sharing an entity id with a
      // persistent scene, or one of them — leaves the game where it is.
      this.refuseSwitch(document);
      // Held before the loading scene goes up, which takes the scene left down:
      // with a build's cache, which keeps nothing nobody holds, what the target
      // shares with it would be freed and fetched again.
      next.take(this.hold(read));
      next.document = document;

      const loading = this.loadingScene;
      if (loading !== null && loading !== next.path && this.asked !== loading) {
        this.loadingUp ??= this.showLoadingScene(loading).finally(() => {
          this.loadingUp = null;
        });
        await this.loadingUp;
        if (next.cancelled || this.disposed) return;
      }

      // Built over frames while the loading scene plays.
      const world = this.made;
      if (world !== null && loading !== null && this.asked === loading && next.path !== loading) {
        next.scene = world.loadScene(next.document, {
          buildBudgetMs: BUILD_BUDGET_MS,
          holds: next.handOver(),
          scenes: this.apiFor(next.path),
        });
      }
      await Promise.all([next.scene?.ready, next.whenLanded()]);
      if (next.scene !== null && !next.cancelled) await this.compile(next.scene);
      if (next.cancelled) return;
      next.settle();
    } catch (cause) {
      next.fail(cause);
    }
  }

  /**
   * An additive load: read, held, and built at the game's budget while the
   * scenes loaded play; `ready` once held and built, and started at `activate`
   * beside them, the active scene staying the active one.
   */
  private loadAdditive(scene: string): SceneLoad {
    const loaded = this.additive.find((load) => load.path === scene || (load.scene !== null && isScene(load.scene, scene)));
    if (loaded !== undefined) return loaded;
    const next = new Switch(
      scene,
      (load) => this.activateAdditive(load),
      (load) => this.cancelAdditive(load),
    );
    this.additive.push(next);
    void this.prepareAdditive(next);
    return next;
  }

  private async prepareAdditive(next: Switch): Promise<void> {
    try {
      const read = await this.options.source.read(next.path);
      const world = this.made;
      if (next.cancelled || this.disposed || world === null) return;
      next.take(this.hold(read));
      next.scene = world.loadScene(this.expand(read), {
        buildBudgetMs: BUILD_BUDGET_MS,
        holds: next.handOver(),
        scenes: this.apiFor(next.path),
      });
      await Promise.all([next.scene.ready, next.whenLanded()]);
      if (!next.cancelled) await this.compile(next.scene);
      if (next.cancelled) return;
      next.settle();
    } catch (cause) {
      // Refused, or unreadable: a later load may try again.
      const at = this.additive.indexOf(next);
      if (at >= 0) this.additive.splice(at, 1);
      next.fail(cause);
    }
  }

  /** Starts an additive scene once it is ready, after an `await`: never inside a frame. */
  private async activateAdditive(next: Switch): Promise<void> {
    if (next.activated || next.cancelled) return;
    await next.decided;
    const world = this.made;
    if (next.activated || next.cancelled || this.disposed || world === null || next.scene === null) return;
    next.activated = true;
    world.startScene(next.scene);
  }

  private cancelAdditive(next: Switch): void {
    if (next.activated || next.cancelled) return;
    next.cancelled = true;
    const at = this.additive.indexOf(next);
    if (at >= 0) this.additive.splice(at, 1);
    next.release();
    const scene = next.scene;
    if (scene === null) return;
    queueMicrotask(() => {
      if (!this.disposed) this.made?.unloadScene(scene);
    });
  }

  /**
   * Puts the loading scene up in place of the active one. Not fatal when it
   * cannot be: the scene asked for is the point, and going straight to it
   * beats stopping because the interstitial is missing.
   */
  private async showLoadingScene(id: SceneId): Promise<void> {
    const world = this.made;
    if (world === null) return;
    try {
      const read = await this.options.source.read(id);
      if (this.disposed) return;
      const holds = this.hold(read);
      const scene = world.loadScene(this.expand(read), { holds, scenes: this.apiFor(id) });
      await Promise.all([scene.ready, landed(holds)]);
      if (this.disposed) return;
      this.leave(world);
      this.show(world, id, scene);
    } catch (cause) {
      console.warn(`[scene] loading scene "${id}" could not be shown`, cause);
    }
  }

  /**
   * Shows a switch's target once it is ready, after an `await`: one a script
   * asks for in a hook runs once the frame is over, never inside it.
   *
   * Built behind the loading scene, the loading scene goes and the target
   * starts. Otherwise the scene left goes first, then the target is built at
   * once and started: two levels are never in memory together.
   */
  private async activate(next: Switch): Promise<void> {
    if (next.activated || next.cancelled) return;
    await next.decided;
    if (next.activated || next.cancelled || this.disposed) return;
    const world = this.made;
    const document = next.document;
    if (world === null || document === null) return;
    // Built at once after the leave: checked again before it, as the world may
    // have changed since `ready` — an additive scene loaded meanwhile.
    if (next.scene === null) {
      try {
        this.refuseSwitch(document);
      } catch (cause) {
        this.cancel(next);
        throw cause;
      }
    }
    next.activated = true;
    if (this.pending === next) this.pending = null;
    const mine = ++this.switches;

    this.leave(world);
    if (next.scene !== null) {
      this.show(world, next.path, next.scene);
      return;
    }
    const scene = world.loadScene(document, { holds: next.handOver(), scenes: this.apiFor(next.path) });
    this.arriving = scene;
    try {
      await scene.ready;
    } catch (cause) {
      // Taken down by a switch that replaced it, or by Stop: nothing to say.
      if (this.switches !== mine) return;
      throw cause;
    }
    if (this.switches !== mine) return;
    this.arriving = null;
    this.show(world, next.path, scene);
  }

  /**
   * Throws, and says, why `document` could not load once the switch has taken
   * down what it takes down — the active scene, and a target still arriving.
   * A restart is no refusal: the active scene leaves first.
   */
  private refuseSwitch(document: SceneDoc): void {
    const world = this.made;
    if (world === null) return;
    const leaving = [world.activeScene, this.arriving].filter((scene) => scene !== null);
    const refusal = world.refusalOf(document, leaving);
    if (refusal === null) return;
    world.warn(refusal);
    throw new Error(refusal);
  }

  /**
   * Drops a switch not yet shown: what it holds is given back, and a target
   * building behind the loading scene is unloaded once the frame is over — a
   * script may cancel from a hook, and a scene goes between frames.
   */
  private cancel(next: Switch): void {
    if (next.activated || next.cancelled) return;
    next.cancelled = true;
    if (this.pending === next) this.pending = null;
    next.release();
    const scene = next.scene;
    if (scene === null) return;
    queueMicrotask(() => {
      if (!this.disposed) this.made?.unloadScene(scene);
    });
  }

  /**
   * Compiles a scene built within the budget before it is ready, while the
   * scenes up keep playing: its programs and pipelines were the start frame's
   * ~700 ms behind the loading scene. A scene built at once is not compiled —
   * nothing is drawn meanwhile, so nothing is kept moving. A compile that
   * fails is said, and the scene is ready anyway: its first frame builds it.
   */
  private async compile(scene: LoadedScene): Promise<void> {
    const view = this.options.view;
    if (view === undefined) return;
    try {
      await view.compile(scene.root);
    } catch (cause) {
      this.made?.warn(`The scene "${scene.name}" could not be compiled ahead: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  /**
   * Takes the active scene down: its scripts hear they are left while all of
   * it is readable, then it goes, and its problems with it. A target an earlier
   * switch was still loading goes too.
   */
  private leave(world: World): void {
    if (this.arriving !== null) world.unloadScene(this.arriving);
    this.arriving = null;
    const left = world.activeScene;
    if (left !== null) world.unloadScene(left);
    world.clearWarnings();
  }

  private show(world: World, asked: string, scene: LoadedScene): void {
    world.setActiveScene(scene);
    world.startScene(scene);
    this.asked = asked;
    this.onSceneChanged?.(asked, world);
  }

  /**
   * The game as one scene's scripts see it: `current` is always that scene.
   *
   * Fixed per scene rather than read from the game: every `onAwake` and
   * `onStart` runs as a scene starts, before the game names it, and a loading
   * scene and the scene it stands in for are loaded at the same time — one name
   * on the game would answer one of them with the other's.
   */
  private apiFor(asked: string): SceneApi {
    return {
      current: asked,
      load: (scene, options) => this.load(scene, options),
      go: (scene) => this.go(scene),
      unload: (scene) => this.unload(scene),
      data: this.data,
    };
  }

  /** Expanded here, once, for every caller: an instance's contents only exist after this. */
  private expand(scene: SceneDoc): SceneDoc {
    return expandPrefabs(this.options.registries, scene, { get: (id) => this.options.prefabs?.get(id) }).scene;
  }

  /**
   * A hold on each asset `scene` names, from its read to its unload, the
   * contents of the prefabs its scripts can instantiate included: drawn by
   * nothing at start, such a prefab's model would otherwise be freed a frame
   * after its last instance went, under a build's idle budget of nothing, and
   * loaded again for the next — a spawner's every crate a fetch.
   */
  private hold(scene: SceneDoc): PreloadHold[] {
    const prefabs = this.options.prefabs ?? NO_PREFABS;
    const materials = this.options.materials ?? NO_MATERIALS;
    return collectSceneAssets(this.options.registries, scene, materials, prefabs, new Set(prefabs.keys())).map((id) =>
      this.preload(id),
    );
  }

  /** One asset held: a sound in the clip cache, anything else in the project's. */
  private preload(assetId: AssetId): PreloadHold {
    // A sound goes to the clip cache and nowhere near the asset one, which
    // would silently do nothing with it: `AssetCache.preload` switches on the
    // extension and holds nothing for one it does not load.
    if (this.clips !== null && this.options.assets.resolver.settings?.(assetId)?.kind === 'audio') {
      const held = this.clips.acquire(assetId);
      let holding = true;
      return {
        // A clip that failed arrives as `null`: settled, which is all a bar counts.
        ready: held.clip.then(() => undefined),
        dispose: () => {
          if (!holding) return;
          holding = false;
          held.release();
        },
      };
    }
    return this.options.assets.preload(assetId);
  }
}

/** Whether `scene` is the one a script names, by its id or its name. */
function isScene(scene: LoadedScene, named: string): boolean {
  return scene.id === named || scene.name === named;
}

function release(holds: readonly Disposable[]): void {
  for (const hold of holds) hold.dispose();
}

/** A persistent scene as `Game.start` read it: expanded and held, or the reason it could not be read. */
type PersistentRead =
  | { readonly id: SceneId; readonly document: SceneDoc; readonly holds: readonly PreloadHold[] }
  | { readonly id: SceneId; readonly document: null; readonly cause: unknown };

/** Gives back what the persistent reads held, for a start stopped before it loaded them. */
function releaseReads(reads: readonly PersistentRead[]): void {
  for (const read of reads) if (read.document !== null) release(read.holds);
}

function landed(holds: readonly PreloadHold[]): Promise<unknown> {
  return Promise.all(holds.map(({ ready }) => ready));
}

/** One switch: its target read and held, maybe built, until it is shown or dropped. */
class Switch implements SceneLoad {
  activated = false;
  cancelled = false;
  readonly ready: Promise<void>;
  /** Settles at `ready`, or when it is dropped: what `activate` waits for. */
  readonly decided: Promise<void>;
  /** The target, its prefabs expanded, once read. */
  document: SceneDoc | null = null;
  /** The target built behind the loading scene, which holds what it read from then. */
  scene: LoadedScene | null = null;

  private holds: readonly PreloadHold[] = [];
  /** Whether `holds` are still its own to give back, rather than a scene's. */
  private owned = false;
  private landedCount = 0;
  private done = false;
  private resolve = (): void => {};
  private reject = (_cause: unknown): void => {};
  private drop = (): void => {};

  constructor(
    readonly path: string,
    private readonly onActivate: (load: Switch) => Promise<void>,
    private readonly onCancel: (load: Switch) => void,
  ) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    // Nobody has to await `ready` — a script may only ever poll `progress` —
    // and an unhandled rejection would then be reported as a crash.
    this.ready.catch(() => {});
    this.decided = new Promise<void>((resolve, reject) => {
      this.drop = resolve;
      this.ready.then(resolve, reject);
    });
    this.decided.catch(() => {});
  }

  /**
   * 0 to 1 across what it holds landing and, behind the loading scene, its
   * entities built: counted per file and per entity rather than by bytes,
   * which are not known until the headers arrive.
   */
  get progress(): number {
    if (this.done) return 1;
    const total = this.holds.length + (this.scene?.order.length ?? 0);
    return total === 0 ? 0 : (this.landedCount + (this.scene?.built ?? 0)) / total;
  }

  /**
   * Shows it. Safe to call before `ready` — it waits.
   *
   * Doing nothing when already activated is deliberate: a Press Start button
   * and an "activate as soon as it is ready" both firing is an ordinary race,
   * not a mistake to report.
   */
  activate(): Promise<void> {
    return this.onActivate(this);
  }

  /** Drops it, if not shown yet. What it held is given back, and the cache's budget decides what stays. */
  cancel(): void {
    this.onCancel(this);
    this.drop();
  }

  take(holds: readonly PreloadHold[]): void {
    this.holds = holds;
    this.owned = true;
  }

  /** Its holds, now the scene's: given back at its unload. */
  handOver(): readonly PreloadHold[] {
    this.owned = false;
    return this.holds;
  }

  whenLanded(): Promise<unknown> {
    return Promise.all(
      this.holds.map(async ({ ready }) => {
        await ready;
        this.landedCount += 1;
      }),
    );
  }

  release(): void {
    if (!this.owned) return;
    this.owned = false;
    release(this.holds);
  }

  settle(): void {
    this.done = true;
    this.resolve();
  }

  fail(cause: unknown): void {
    this.reject(cause);
  }
}
