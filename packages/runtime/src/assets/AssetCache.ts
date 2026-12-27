import type { AssetId, AssetKindId, Disposable, Registry } from '@three-studio/core';
import type { AssetLoader } from './assetLoader';
import type { AssetResolver } from './AssetResolver';

/** An asset's value, and what keeps it loaded while it is used: see `defineAssetLoader`. */
export interface AssetHold<T> extends Disposable {
  /** `null` for what cannot be used: a file its loader cannot read, an asset of another kind, one the project lacks. */
  readonly value: Promise<T | null>;
  /** The same, read at once: `null` until it is there. */
  readonly landed: T | null;
}

/** A file held ahead of whoever will draw it. */
export interface PreloadHold extends Disposable {
  /** Settles once the file has arrived or failed: what a loading bar counts. */
  readonly ready: Promise<void>;
}

/** What the cache reads of the registries: how each kind loads. */
export interface LoaderRegistries {
  readonly assetLoaders: Registry<AssetKindId, AssetLoader<unknown>>;
}

/** What the cache keeps of an asset: a value its kind's loader read, which that loader alone can hand out and free. */
interface Entry {
  readonly id: AssetId;
  readonly loader: AssetLoader<unknown>;
  /** Where it waits once nothing holds it. */
  readonly idle: Idle;
  holds: number;
  /** About what freeing it gives back, counted once it lands. */
  bytes: number;
  /** Whether the file has arrived. */
  landed: boolean;
}

/**
 * Landed entries nothing holds, in the order they were let go: the first is
 * the oldest, and a hold takes an entry back out. No sort, ever.
 */
class Idle {
  readonly entries = new Set<Entry>();
  bytes = 0;

  constructor(public budgetBytes: number) {}

  add(entry: Entry): void {
    this.entries.add(entry);
    this.bytes += entry.bytes;
  }

  /** Takes an entry out, and says whether it was in. */
  take(entry: Entry): boolean {
    if (!this.entries.delete(entry)) return false;
    this.bytes -= entry.bytes;
    return true;
  }
}

/**
 * The project's loaded files, shared by every world that runs the project, and
 * freed once nothing holds them. What a file becomes, how much it weighs and
 * how it is freed are its kind's loader's to say.
 *
 * **A holder takes a hold and gives it back; it never frees.** A model's
 * geometry and images, and an image's pixels, are shared by every placement in
 * every world — the edit view and Play alike — so no single holder can know
 * that it was the last. Each scene once kept a cache of its own and freed it
 * wholesale with the scene: Play parsed a second copy of every model the edit
 * view already held, an editing session kept every model it had ever loaded,
 * and nothing freed a model's textures at all.
 *
 * **What nothing holds stays while it fits the idle budget**, oldest out first:
 * an undo of a delete, or a second Play, then finds the model where it was.
 * Every entry costs at least a byte, so a budget of 0 keeps nothing. A loader
 * may give its own values a budget apart.
 *
 * **What is evicted is freed at the next `beginFrame`**, never at the release:
 * the frame in flight may still be drawing it, and freeing a buffer a pass is
 * encoding is a crash, not a dropped frame. The window's loop begins the frame,
 * once — never a world or a binder, two of which may share one window, and a
 * second flush in one frame would free what its first half had just let go of.
 */
export class AssetCache {
  /** The project's one way to its files. */
  readonly resolver: AssetResolver;
  private readonly entries = new Map<AssetId, Entry>();
  private readonly loaders: LoaderRegistries['assetLoaders'];
  private readonly idle: Idle;
  /** The same for the values of each loader that gave a budget of its own. */
  private readonly idleApart = new Map<AssetLoader<unknown>, Idle>();
  /** Evicted, and waiting for the frame that may still draw them to pass. */
  private readonly evicted: Entry[] = [];
  private disposed = false;

  constructor(
    registries: LoaderRegistries,
    options: { readonly resolver: AssetResolver; readonly idleBudgetBytes: number },
  ) {
    this.resolver = options.resolver;
    this.loaders = registries.assetLoaders;
    this.idle = new Idle(options.idleBudgetBytes);
  }

  /**
   * Whether this asset can be loaded at all.
   *
   * `AssetResolver.url` already documents its `null` as "a scene referencing a
   * deleted file", which is an ordinary state and not a failure — so it is worth
   * asking before loading rather than finding out from what comes back.
   */
  knows(assetId: AssetId): boolean {
    return this.resolver.url(assetId) !== null;
  }

  /**
   * What an asset's file became, typed by the loader of its kind.
   *
   * Taken at once, before anything is awaited, so a value still loading is
   * held: a holder that goes meanwhile gives back what it took, and one that
   * comes finds the load already under way. One the loader could not read is
   * said, forgotten, and read again by the next hold; one it cannot use is kept
   * as `null`, and asked for no more.
   */
  hold<T>(loader: AssetLoader<T>, assetId: AssetId): AssetHold<T> {
    const entry = this.entryOf(loader, assetId);
    if (entry === null) return { value: Promise.resolve(null), landed: null, dispose: () => {} };
    return {
      value: loader.valueOf(entry),
      get landed() {
        return loader.landed(entry);
      },
      dispose: this.take(entry),
    };
  }

  /**
   * Holds an asset ahead of whoever will use it: what a loading bar counts.
   *
   * `ready` settles whether the file arrived or not — a scene with one broken
   * texture still has to open, and the failure belongs in the console rather
   * than in a bar that never fills. A kind nothing loads (a script), or whose
   * loader reads it at its first use, is held by nothing and ready at once. How
   * long the hold lasts is the caller's to decide.
   */
  preload(assetId: AssetId): PreloadHold {
    const settings = this.resolver.settings(assetId);
    const loader = settings === null ? undefined : this.loaders.get(settings.kind);
    if (settings === null || loader === undefined || !loader.ahead(settings)) {
      return { ready: Promise.resolve(), dispose: () => {} };
    }
    const { value, dispose } = this.hold(loader, assetId);
    return { ready: value.then(() => undefined), dispose };
  }

  /** What may stay loaded with nothing holding it, in bytes: for the tests and a checkpoint, as `stats` is. */
  get idleBudget(): number {
    return this.idle.budgetBytes;
  }

  /** What may stay loaded with nothing holding it. A lower budget evicts at once. */
  setIdleBudgetBytes(bytes: number): void {
    this.idle.budgetBytes = bytes;
    this.trim(this.idle);
  }

  /**
   * Forgets what an asset's file became — its settings or its file changed —, so
   * the next hold loads it afresh, through the resolver's new settings and URL.
   * An idle entry is evicted, freed at the next frame; a held one at its last
   * release, which is the frame after its holders took their new holds.
   */
  invalidate(assetId: AssetId): void {
    const entry = this.entries.get(assetId);
    if (entry === undefined) return;
    this.forget(entry);
    if (entry.idle.take(entry)) this.evicted.push(entry);
  }

  /**
   * Frees what was evicted before the frame in flight. Once per frame, by the
   * window's loop, which forgets three's render lists when this frees anything:
   * a list not drawn again keeps what it last drew (`forgetRenderLists`).
   *
   * @returns How many entries it freed.
   */
  beginFrame(): number {
    const freed = this.evicted.length;
    if (freed === 0) return 0;
    for (const entry of this.evicted) entry.loader.free(entry);
    this.evicted.length = 0;
    return freed;
  }

  /** For the tests, and for a checkpoint reading the editor through its devtools. */
  get stats(): { readonly entries: number; readonly held: number; readonly idleBytes: number } {
    let held = 0;
    let idleBytes = 0;
    for (const entry of this.entries.values()) {
      held += entry.holds;
      if (entry.idle.entries.has(entry)) idleBytes += entry.bytes;
    }
    return { entries: this.entries.size, held, idleBytes };
  }

  /**
   * Frees everything, held or not, and what waits for a frame.
   *
   * The window is going and nothing draws any more, so there is no frame to
   * wait for. A load still in flight is freed when it lands.
   */
  dispose(): void {
    this.disposed = true;
    for (const entry of [...this.entries.values()]) {
      this.forget(entry);
      entry.idle.take(entry);
      if (entry.landed) this.evicted.push(entry);
    }
    this.beginFrame();
  }

  /** The entry of an asset, its load started by the first to ask; `null` for an asset `loader` does not read. */
  private entryOf(loader: AssetLoader<unknown>, assetId: AssetId): Entry | null {
    const url = this.resolver.url(assetId);
    const settings = this.resolver.settings(assetId);
    if (url === null || settings?.kind !== loader.id) return null;
    const found = this.entries.get(assetId);
    if (found !== undefined) return found;

    const entry: Entry = { id: assetId, loader, idle: this.idleOf(loader), holds: 0, bytes: 0, landed: false };
    this.entries.set(assetId, entry);
    // Heard before any holder's: what lands has landed by the time a holder is
    // told, and what failed is forgotten by the time one asks again. Kept, a
    // failure would answer every later hold, a re-import's included.
    void loader.read(entry, { assetId, url, settings }).then(
      (bytes) => this.land(entry, bytes),
      (cause: unknown) => {
        this.forget(entry);
        console.warn(`[assets] could not load ${assetId}`, cause);
      },
    );
    return entry;
  }

  private idleOf(loader: AssetLoader<unknown>): Idle {
    if (loader.idleBudgetBytes === undefined) return this.idle;
    const own = this.idleApart.get(loader) ?? new Idle(loader.idleBudgetBytes);
    this.idleApart.set(loader, own);
    return own;
  }

  /**
   * A file has arrived: its bytes count from now on, and with no hold left it
   * is idle. Every entry costs at least a byte, which is what makes a budget
   * of 0 keep nothing.
   */
  private land(entry: Entry, bytes: number): void {
    entry.landed = true;
    entry.bytes = Math.max(1, bytes);
    if (this.disposed) {
      entry.loader.free(entry);
      return;
    }
    // Invalidated while it loaded: freed once nothing holds it, never idle.
    if (!this.owns(entry)) {
      if (entry.holds === 0) this.evicted.push(entry);
      return;
    }
    if (entry.holds === 0) this.makeIdle(entry);
  }

  /**
   * Counts a hold, and hands back what gives it back.
   *
   * Once: a second call does nothing. And to that entry only, while its id
   * still names it — the rule `Registry` keeps for a registration — so a hold
   * kept past an eviction can never give back a later load of the same file.
   */
  private take(entry: Entry): () => void {
    entry.idle.take(entry);
    entry.holds += 1;

    let held = true;
    return () => {
      if (!held) return;
      held = false;
      entry.holds -= 1;
      if (entry.holds !== 0 || !entry.landed) return;
      if (this.owns(entry)) this.makeIdle(entry);
      // Forgotten while held — invalidated: nothing can hold it again, so its
      // last release frees it at the next frame. Not after `dispose`, which
      // has freed it already.
      else if (!this.disposed) this.evicted.push(entry);
    };
  }

  private makeIdle(entry: Entry): void {
    entry.idle.add(entry);
    this.trim(entry.idle);
  }

  /** Evicts the oldest idle entries until the rest fit their budget. */
  private trim(idle: Idle): void {
    for (const entry of idle.entries) {
      if (idle.bytes <= idle.budgetBytes) return;
      idle.take(entry);
      this.forget(entry);
      this.evicted.push(entry);
    }
  }

  private owns(entry: Entry): boolean {
    return this.entries.get(entry.id) === entry;
  }

  /** Takes an entry out of the cache, so the next hold of its id loads afresh. */
  private forget(entry: Entry): void {
    if (this.owns(entry)) this.entries.delete(entry.id);
  }
}
