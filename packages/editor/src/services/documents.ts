import {
  assertDefined,
  createEmptyScene,
  expandPrefabs,
  prefabToScene,
  sceneToPrefab,
  splitInstancedId,
  validateHierarchy,
  type AssetId,
  type EntityId,
  type ExpandedScene,
  type PrefabDoc,
  type SceneDoc,
} from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import { applyPatches, enableMapSet, enablePatches, produceWithPatches, type Patch } from 'immer';
import { createStore } from 'zustand';
import { pushEdit, type FileWrite, type HistoryEntry } from '../state/history';
import { createRevisionLog, type Changes } from '../state/revisionLog';
import { sameData } from '../state/sameData';
import { Selection } from '../state/selection';
import type { AssetsService } from './assets';
import type { NotificationsService } from './notifications';
import { sceneLocked, type PlayService } from './play';
import type { ReadonlyStore } from './store';

/*
 * The window's documents: the scene, and the prefabs opened over it.
 *
 * Each document is a record — its content, its history, its save marker, its
 * selection — and the deepest open one is what the edit view and every panel
 * show. A record, not an object with a store of its own: a reader outside
 * React would otherwise resubscribe each time another document became active,
 * where one store is read with one subscription. A record holds no resource, so
 * opening one pushes it and closing one drops it, and nothing is disposed.
 *
 * Prefab Mode was a stack of frames holding what was set aside — the scene,
 * its selection, its undo stack — swapped in and out of one module document.
 * Each open document now keeps its own, untouched while another is active, so
 * leaving a prefab finds the scene exactly as it was left, and nothing is ever
 * copied aside or put back.
 */

export type { Changes } from '../state/revisionLog';

export interface Document {
  /** A prefab's through `prefabToScene`: the hierarchy, the gizmo and the binder all keep working on a `SceneDoc`. */
  readonly content: SceneDoc;
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
  /**
   * The save marker: up at an edit, down at its undo. `revision !==
   * savedRevision` is what "unsaved" means — a marker rather than a boolean,
   * because with a boolean undoing back to the last save leaves the document
   * marked modified for ever.
   */
  readonly revision: number;
  /** The revision that is on disk. */
  readonly savedRevision: number;
  readonly selection: readonly EntityId[];
}

export interface PrefabDocument extends Document {
  readonly assetId: AssetId;
  readonly name: string;
}

export interface DocumentsState {
  /** Always open: an empty scene until the project opens. */
  readonly scene: Document;
  /** Prefab Mode: the prefabs opened over the scene, deepest last. */
  readonly prefabs: readonly PrefabDocument[];
  /**
   * Bumped by a change that alters what something *lists* — an entity added
   * or removed, renamed, hidden, reparented, given a component — and whenever
   * another document becomes active.
   *
   * A transform does not, and neither does a value written *inside* a
   * component. The hierarchy's row model, a full walk of the scene, used to be
   * rebuilt on every mutation because its memo depended on the scene — so
   * dragging one cube rebuilt two thousand rows sixty times a second to produce
   * exactly the same list. Panels depend on this instead.
   *
   * The window's, not a document's: two documents can hold the same count, and
   * a panel memoised on a per-document counter would keep the rows of the one
   * it left.
   */
  readonly structureRevision: number;
  /**
   * Bumped by any write under `components`, however deep, and whenever another
   * document becomes active.
   *
   * The Inspector's signal, and the reason it is not `structureRevision`: a
   * component lives in `scene.components`, not in its entity, so nothing about
   * the `EntityDoc` moves when one is added, edited or removed. Separate because
   * the two want opposite answers: a roughness slider must reach the Inspector
   * sixty times a second and must not reach the hierarchy at all.
   */
  readonly componentRevision: number;
}

/** The document every panel shows: the deepest open prefab, or the scene. */
export function activeDocument(state: DocumentsState): Document {
  return state.prefabs.at(-1) ?? state.scene;
}

export interface MutationOptions {
  /**
   * Consecutive mutations sharing a key collapse into one history entry. Used
   * by gizmo drags and slider scrubs, which otherwise produce hundreds of
   * undo steps for a single user gesture.
   */
  coalesceKey?: string;
  /**
   * Writes to other files that are taken back with this edit, in a single step,
   * and that this edit makes: the service writes each `after` the file does not
   * already hold. Writing an asset and clearing what it replaced are one action
   * to the user; two history entries would need two Cmd+Z.
   */
  writes?: readonly FileWrite[];
  /**
   * What is selected once this has happened, written with the content in the
   * same change.
   *
   * The function form is for commands that only learn the new ids from their own
   * recipe — `duplicateEntities` above all. It is handed the scene the recipe
   * produced, not the one it started from.
   *
   * Setting the selection *after* `mutate` was the defect: the change was not in
   * the entry, so undo could not take it back.
   */
  select?: readonly EntityId[] | ((scene: SceneDoc) => readonly EntityId[]);
}

export interface DocumentsService {
  readonly store: ReadonlyStore<DocumentsState>;

  // The active document.

  /** Its content. */
  content(): SceneDoc;
  /** Its content with every prefab instance replaced by what it holds: what is drawn. */
  expanded(): ExpandedScene;
  /** Its selection, against the expanded content. */
  selection(): Selection;
  select(ids: readonly EntityId[]): void;
  /**
   * The only way to change a document. Everything else is a wrapper over this.
   * Refused from the press of Play until Stop, as `undo` and `redo` are.
   */
  mutate(label: string, recipe: (draft: SceneDoc) => void, options?: MutationOptions): void;
  /**
   * An undo step made of writes to other files alone, which it makes: a linked
   * material's field edited, where the document does not move.
   */
  recordWrites(label: string, writes: readonly FileWrite[]): void;
  undo(): void;
  redo(): void;
  /**
   * What has changed since `since`, and the revision that answer is good for.
   * Each consumer remembers its own `since`, and nobody clears anything: a
   * shared buffer the first consumer drained was why there could only ever be
   * one viewport.
   */
  changesSince(since: number): Changes;
  /** Whether the scene is held still: from the press of Play until Stop. */
  locked(): boolean;

  // The scene document.

  /**
   * Makes `content` the scene document — opening a scene, or reverting it to
   * its file: a clean document with no history. Any open prefab is dropped
   * with what it held: whoever loads leaves Prefab Mode first.
   */
  load(content: SceneDoc, selection?: readonly EntityId[]): void;
  /**
   * Makes the scene document another scene's: its id and name, and nothing
   * else.
   *
   * For Save As, once the copy's file holds the document under those two. Not
   * an edit: an undo entry would put the original's id back into the copy's
   * file, two files claiming one scene. Not unsaved work: the file already
   * holds it. And not a change any consumer reads — the viewport, the hierarchy
   * and the Inspector draw neither field — so the revision log hears nothing.
   */
  adoptIdentity(identity: Pick<SceneDoc, 'id' | 'name'>): void;
  /** Records that the scene's file holds its document as it stood at `revision`. */
  sceneSaved(revision: number): void;

  // Prefab Mode.

  /** Opens a prefab over whatever is open: its root selected, an empty history. */
  openPrefab(assetId: AssetId): void;
  /** Leaves the open prefabs down to `depth` of them, innermost first, saving each on the way. */
  closePrefabs(depth?: number): Promise<void>;
  /** Saves every open prefab, innermost first, and leaves them all open. */
  savePrefabs(): Promise<void>;
  /**
   * The scene, and the prefab table with each open prefab's content written
   * over its original: what leaving Prefab Mode would leave behind, without
   * leaving it. The table unchanged in a scene. For a launch, which runs what
   * is on screen and may neither save nor change what the person is editing.
   */
  composed(): { readonly scene: SceneDoc; readonly prefabs: ReadonlyMap<AssetId, PrefabDoc> };
}

// The documents keep their entities in Maps, which immer drafts, patches and
// freezes only with this plugin: without it the first edit throws.
enableMapSet();
enablePatches();

/**
 * Drops selected ids that no longer name anything.
 *
 * Checked against the document rather than the expanded scene, on purpose: an
 * expanded id (`owner/local`) is not in `scene.entities` and would all be thrown
 * away, which is every selection made inside a prefab. What is asked instead is
 * whether the instance that produces it is still there. That keeps an id whose
 * `local` half no longer resolves — coarser, but wrong in the harmless
 * direction, where the alternative clears a selection the user can see.
 */
export function pruneSelection(scene: SceneDoc, selection: readonly EntityId[]): readonly EntityId[] {
  const kept = selection.filter((id) => {
    const parts = splitInstancedId(id);
    return scene.entities.has(parts === null ? id : parts.owner);
  });
  // Same array when nothing went, so subscribers do not see a change.
  return kept.length === selection.length ? selection : kept;
}

/**
 * Whether a patch set could have changed the shape of the tree.
 *
 * Only three things can: `rootOrder`, an entity's `parent` or `children`, and an
 * entity appearing or disappearing (a two-segment path under `entities`). A
 * gizmo drag writes `entities.<id>.transform.position` and nothing else, so it
 * cannot break an edge — which is what makes the check below free on the one
 * path that runs every frame.
 */
function touchesHierarchy(patches: readonly Patch[]): boolean {
  return patches.some((patch) => {
    const [root, , third] = patch.path;
    if (root === 'rootOrder') return true;
    if (root !== 'entities') return false;
    // `['entities']` replaces the table; `['entities', id]` adds or removes one.
    if (patch.path.length <= 2) return true;
    return third === 'parent' || third === 'children';
  });
}

/**
 * Shouts in development when a mutation left the hierarchy inconsistent.
 *
 * The three stored copies of the tree — `parent`, `children[]`, `rootOrder` —
 * used to be checked only by `repairHierarchy`, at load. An edit that broke an
 * edge stayed broken all session and was quietly healed on the next open, which
 * is why it survived so long: nothing said anything until the evidence was gone.
 *
 * Console rather than a throw. A half-written document is not worth losing the
 * session over, and `graph.ts` refuses the operations that would cause this — so
 * anything reaching here is a path that bypassed it, which is exactly what wants
 * naming out loud.
 *
 * Development only, and only for a patch set that touched the tree. Both halves
 * were measured rather than assumed: validating every mutation cost 0.8ms of a
 * 13ms frame at 2000 entities, on a drag that cannot break an edge in the first
 * place.
 */
function assertHierarchy(scene: SceneDoc, patches: readonly Patch[], label: string): void {
  if (!import.meta.env.DEV || !touchesHierarchy(patches)) return;
  const problems = validateHierarchy(scene);
  if (problems.length === 0) return;
  console.error(`[document] "${label}" left the hierarchy inconsistent:\n  ${problems.join('\n  ')}`);
}

const unsaved = (document: Document): boolean => document.revision !== document.savedRevision;

/** A document just opened from what its file holds: clean, with no history. */
function opened(content: SceneDoc, selection: readonly EntityId[]): Document {
  return { content, past: [], future: [], revision: 0, savedRevision: 0, selection };
}

/** The state with `next` as its active document, whichever that is. */
function withActive(state: DocumentsState, next: Document): Pick<DocumentsState, 'scene' | 'prefabs'> {
  const deepest = state.prefabs.at(-1);
  if (deepest === undefined) return { scene: next, prefabs: state.prefabs };
  return { scene: state.scene, prefabs: [...state.prefabs.slice(0, -1), { ...deepest, ...next }] };
}

type Side = 'before' | 'after';

/** What the file `write` names holds now, as this window last read or wrote it: `null` for a prefab with no file. */
function heldNow(assets: AssetsService, write: FileWrite): unknown {
  return write.kind === 'values'
    ? assets.values(write.assetKind, write.asset)
    : (assets.store.getState().prefabs.get(write.asset) ?? null);
}

/** Writes one side of `write` to its file: a prefab `null` there is removed, and one with no file yet is created. */
async function put(assets: AssetsService, write: FileWrite, side: Side): Promise<void> {
  if (write.kind === 'values') return assets.saveValues(write.assetKind, write.asset, write[side]);
  const prefab = write[side];
  if (prefab === null) {
    const path = assets.byId(write.asset)?.path;
    if (path !== undefined) await assets.remove(path);
  } else if (assets.store.getState().prefabs.has(write.asset)) {
    await assets.savePrefab(write.asset, prefab);
  } else {
    // Under the id it had: the instance an undo's patches put back names it.
    await assets.createPrefab(prefab.name, prefab, write.asset);
  }
}

/**
 * The window's documents service. Takes Play, whose state is the scene lock
 * and whose toast says a refusal; Play takes no document back.
 */
export function createDocumentsService({
  registries,
  play,
  assets,
  notifications,
}: {
  readonly registries: RuntimeRegistries;
  readonly play: PlayService;
  readonly assets: AssetsService;
  readonly notifications: NotificationsService;
}): DocumentsService {
  const store = createStore<DocumentsState>()(() => ({
    scene: opened(createEmptyScene(), []),
    prefabs: [],
    structureRevision: 0,
    componentRevision: 0,
  }));
  const log = createRevisionLog();

  /*
   * The active document with every prefab instance replaced by its contents,
   * shared by everyone who needs to see inside an instance, and recomputed only
   * when the content or the prefab table moved.
   *
   * **Identity is the signal**, and immer is what makes it exact: anything a
   * mutation did not touch keeps its reference, so `content === memo.content` is
   * a true "the document did not change". The previous result is handed back to
   * `expandPrefabs` so an instance nothing touched gives back the entities and
   * components it produced last time. That is not an optimisation of this
   * memo: the binder decides what to rebuild by comparing identity, so without
   * it every geometry in the scene is thrown away on each keystroke.
   *
   * This does not replace the panels' own signals, and must not: the content
   * changes on every frame of a gizmo drag, and the hierarchy does not rebuild
   * four thousand rows when only a transform moved — 422 ms per nudge, of which
   * 404 ms was that walk.
   */
  let expansion: {
    readonly content: SceneDoc;
    readonly prefabs: ReadonlyMap<AssetId, PrefabDoc>;
    readonly expanded: ExpandedScene;
  } | null = null;
  /** The active selection, memoised on the ids and the expanded scene: a hierarchy row asks `has()` on every render. */
  let selected: { readonly ids: readonly EntityId[]; readonly scene: SceneDoc; readonly value: Selection } | null = null;

  /**
   * The lock's backstop: whether `label` is refused because the game is
   * running, said to the person when it is.
   *
   * A backstop, not the lock itself. Every gesture asks the lock before it
   * starts, because some write an asset or open a dialog before they reach the
   * document — Create Prefab writes the prefab first, Save as Asset the
   * material — and a refusal that came only here would leave an orphan asset
   * behind. What this catches is a gesture that forgot to ask: refused all the
   * same, and said all the same, in Play's one toast. Named in development, so
   * that it gets fixed where it starts.
   */
  const refused = (label: string): boolean => {
    if (!service.locked()) return false;
    if (import.meta.env.DEV) {
      console.error(
        `[document] "${label}" reached the document while the game runs; whatever asked for it should have asked the scene lock first.`,
      );
    }
    play.refuse();
    return true;
  };

  /**
   * Another document is active, or the scene is another one: every consumer
   * re-reads whatever its own `since` is, and both signals move — a delta
   * cannot express "this is a different document".
   */
  const switched = (state: DocumentsState, next: Pick<DocumentsState, 'scene' | 'prefabs'>): void => {
    log.noteWholeDocument();
    store.setState({
      ...next,
      structureRevision: state.structureRevision + 1,
      componentRevision: state.componentRevision + 1,
    });
  };

  /** The active document moved by `patches`, with what they touched told to the signals. */
  const moved = (state: DocumentsState, next: Document, patches: readonly Patch[], label: string): void => {
    assertHierarchy(next.content, patches, label);
    const touched = log.note(patches);
    store.setState({
      ...withActive(state, next),
      structureRevision: state.structureRevision + (touched.structural ? 1 : 0),
      componentRevision: state.componentRevision + (touched.component ? 1 : 0),
    });
  };

  const warn = (title: string, description?: string): void => {
    notifications.push(description === undefined ? { kind: 'warning', title } : { kind: 'warning', title, description });
  };

  /*
   * Every file write the documents make, one after another: a step's, then its
   * undo's, then its redo's. Each compares its file with what it expects once
   * the write before it has landed: an undo asked while the step's own write
   * was still on its way would find the file as it was before the step, and
   * leave it there.
   */
  let writing: Promise<void> = Promise.resolve();

  const nameOf = (write: FileWrite): string =>
    assets.byId(write.asset)?.name ??
    (write.kind === 'prefab' ? (write.after ?? write.before)?.name : undefined) ??
    'an asset';

  /**
   * Brings each file of `writes` to its `to` side, after every write asked
   * before. A file that holds it already is not written: the step's own write,
   * when the gesture had to make it first — Create Prefab, to learn the id.
   *
   * `guarded`, for an undo or a redo: only a file that still holds the other
   * side is written. One that holds anything else was changed after the step —
   * by Prefab Mode, another window, the Project panel — and is left as it is,
   * said once for the step. Compared by content, not identity: a refresh reads
   * every file into new objects that hold the same values.
   */
  const writeFiles = (writes: readonly FileWrite[], to: Side, guarded: boolean): void => {
    if (writes.length === 0) return;
    const from: Side = to === 'before' ? 'after' : 'before';
    // Taken back last write first, as patches are.
    const ordered = to === 'before' ? [...writes].reverse() : writes;
    writing = writing.then(async () => {
      const left: string[] = [];
      for (const write of ordered) {
        const held = heldNow(assets, write);
        if (sameData(held, write[to])) continue;
        if (guarded && !sameData(held, write[from])) {
          left.push(`"${nameOf(write)}"`);
          continue;
        }
        try {
          await put(assets, write, to);
        } catch (cause) {
          notifications.push({
            kind: 'error',
            title: `Could not write "${nameOf(write)}"`,
            description: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
      if (left.length === 0) return;
      const [them, they] = left.length === 1 ? ['it is', 'it'] : ['they are', 'they'];
      warn(`Left ${left.join(', ')} as ${them}: ${they} changed after this step`);
    });
  };

  const service: DocumentsService = {
    store,

    content: () => activeDocument(store.getState()).content,

    expanded() {
      const content = service.content();
      const prefabs = assets.store.getState().prefabs;
      if (expansion !== null && expansion.content === content && expansion.prefabs === prefabs) return expansion.expanded;
      expansion = { content, prefabs, expanded: expandPrefabs(registries, content, prefabs, expansion?.expanded) };
      return expansion.expanded;
    },

    selection() {
      const ids = activeDocument(store.getState()).selection;
      const scene = service.expanded().scene;
      if (selected !== null && selected.ids === ids && selected.scene === scene) return selected.value;
      selected = { ids, scene, value: Selection.of(ids, scene) };
      return selected.value;
    },

    select(ids) {
      const state = store.getState();
      const active = activeDocument(state);
      if (active.selection === ids) return;
      store.setState(withActive(state, { ...active, selection: ids }));
    },

    mutate(label, recipe, options) {
      // Before the recipe runs: a refused edit leaves nothing behind, the
      // writes to other files it carries included.
      if (refused(label)) return;
      const writes = options?.writes ?? [];
      const state = store.getState();
      const active = activeDocument(state);
      const [content, patches, inverse] = produceWithPatches(active.content, recipe);
      if (patches.length === 0) {
        // The document did not move, but the files did: that still has to be
        // undoable.
        if (writes.length > 0) service.recordWrites(label, writes);
        return;
      }
      const asked = typeof options?.select === 'function' ? options.select(content) : options?.select;
      // With the content, in one change: a subscriber never reads new ids
      // against the old content, nor the other way round.
      const selection = pruneSelection(content, asked ?? active.selection);
      const past = pushEdit(active.past, {
        label,
        patches: [...patches],
        inverse: [...inverse],
        selectionBefore: active.selection,
        selectionAfter: selection,
        coalesceKey: options?.coalesceKey ?? null,
        writes,
      });
      moved(state, { ...active, content, past, future: [], revision: active.revision + 1, selection }, patches, label);
      writeFiles(writes, 'after', false);
    },

    // Not refused while the game runs. The writes are an asset's, and assets
    // stay editable during Play; they ride the document's stack only so that
    // one Cmd+Z takes them back. The lock is on the document's content.
    recordWrites(label, writes) {
      const state = store.getState();
      const active = activeDocument(state);
      // Carries a selection like any other entry: without one, undoing a
      // material edit would leave whatever the previous entry happened to select.
      const entry: HistoryEntry = {
        label,
        patches: [],
        inverse: [],
        selectionBefore: active.selection,
        selectionAfter: active.selection,
        coalesceKey: null,
        writes,
      };
      // Unsaved work too: it writes a file, and the entry that would take it
      // back is only in memory.
      store.setState(
        withActive(state, { ...active, past: pushEdit(active.past, entry), future: [], revision: active.revision + 1 }),
      );
      writeFiles(writes, 'after', false);
    },

    undo() {
      const state = store.getState();
      const active = activeDocument(state);
      const entry = active.past.at(-1);
      if (!entry) return;
      // An undo moves the document like any edit. Asked before the files are
      // written back, which would otherwise leave the assets and the document
      // apart — and after the entry is found: with nothing to take back there
      // is nothing to refuse.
      if (refused(`undo ${entry.label}`)) return;
      writeFiles(entry.writes, 'before', true);
      const content = applyPatches(active.content, entry.inverse);
      moved(
        state,
        {
          ...active,
          content,
          past: active.past.slice(0, -1),
          future: [entry, ...active.future],
          // Down, not up: this is what lets undoing back to the last save report
          // the document as saved again. The log's own counter keeps climbing.
          revision: active.revision - 1,
          // Pruned as well as restored: undoing an edit that came *after* a
          // delete can name an entity this content no longer holds.
          selection: pruneSelection(content, entry.selectionBefore),
        },
        // An undo's delta is that of its inverse patches, and an inverse patch
        // set restores a shape nobody wrote by hand: checked on the way back too.
        entry.inverse,
        `undo ${entry.label}`,
      );
    },

    redo() {
      const state = store.getState();
      const active = activeDocument(state);
      const [entry, ...rest] = active.future;
      if (!entry) return;
      if (refused(`redo ${entry.label}`)) return;
      writeFiles(entry.writes, 'after', true);
      const content = applyPatches(active.content, entry.patches);
      moved(
        state,
        {
          ...active,
          content,
          past: [...active.past, entry],
          future: rest,
          revision: active.revision + 1,
          selection: pruneSelection(content, entry.selectionAfter),
        },
        entry.patches,
        `redo ${entry.label}`,
      );
    },

    changesSince: (since) => log.since(since),

    locked: () => sceneLocked(play.store.getState().playState),

    // Not refused while the game runs, and neither is anything below that is
    // not an edit: a load, an identity, a save, Prefab Mode left.
    load(content, selection = []) {
      switched(store.getState(), { scene: opened(content, pruneSelection(content, selection)), prefabs: [] });
    },

    adoptIdentity({ id, name }) {
      const { scene } = store.getState();
      store.setState({ scene: { ...scene, content: { ...scene.content, id, name } } });
    },

    sceneSaved(revision) {
      const { scene } = store.getState();
      store.setState({ scene: { ...scene, savedRevision: revision } });
    },

    openPrefab(assetId) {
      // Not while the game runs: a prefab edited now would not reach the
      // running game — Play hands the game the prefab table it read when it
      // started — and what is refused here is a mode, not an edit, so it says
      // so in words of its own.
      if (service.locked()) return warn('Stop the game to open a prefab');
      const prefab = assets.store.getState().prefabs.get(assetId);
      if (!prefab) return warn('That prefab is not in the project');
      const state = store.getState();
      // A prefab that is already open cannot be opened inside itself. Reachable
      // by hand-editing a file, and a breadcrumb that repeats is a breadcrumb
      // nobody can read their way out of.
      if (state.prefabs.some((document) => document.assetId === assetId)) {
        return warn(`"${prefab.name}" is already open`, 'Use the breadcrumb to go back to it.');
      }
      // An empty history of its own: an undo in Prefab Mode taking back a scene
      // edit made ten minutes ago is the kind of surprise that costs someone an
      // afternoon. The scene's stays with the scene's record, untouched.
      switched(state, {
        scene: state.scene,
        prefabs: [...state.prefabs, { ...opened(prefabToScene(prefab), [prefab.root]), assetId, name: prefab.name }],
      });
    },

    async closePrefabs(depth = 0) {
      const target = Math.max(0, depth);
      // Innermost first, so each is saved over the original the one below it
      // will read when its own turn comes.
      while (store.getState().prefabs.length > target) {
        const deepest = assertDefined(store.getState().prefabs.at(-1), 'the deepest open prefab');
        const original = assets.store.getState().prefabs.get(deepest.assetId);
        // Saved on the way out rather than on a button. Unity defaults to auto
        // save in Prefab Mode, and the alternative — a mode you can leave having
        // silently lost the last ten minutes — is not worth the toggle. A prefab
        // gone from the project is not written back.
        if (original) await assets.savePrefab(deepest.assetId, sceneToPrefab(deepest.content, original));
        const state = store.getState();
        switched(state, { scene: state.scene, prefabs: state.prefabs.slice(0, -1) });
      }
    },

    async savePrefabs() {
      for (const document of [...store.getState().prefabs].reverse()) {
        const original = assets.store.getState().prefabs.get(document.assetId);
        if (!original) continue;
        await assets.savePrefab(document.assetId, sceneToPrefab(document.content, original));
        // Clean at what was written: an edit made while the write was awaited
        // stays unsaved.
        const { prefabs } = store.getState();
        store.setState({
          prefabs: prefabs.map((open) =>
            open.assetId === document.assetId ? { ...open, savedRevision: document.revision } : open,
          ),
        });
      }
    },

    composed() {
      const state = store.getState();
      const stored = assets.store.getState().prefabs;
      if (state.prefabs.length === 0) return { scene: state.scene.content, prefabs: stored };
      const prefabs = new Map(stored);
      for (const document of state.prefabs) {
        // `closePrefabs` saves nothing for a prefab gone from the project, so
        // neither does this.
        const original = stored.get(document.assetId);
        if (original) prefabs.set(document.assetId, sceneToPrefab(document.content, original));
      }
      return { scene: state.scene.content, prefabs };
    },
  };
  return service;
}

/*
 * Selectors, for components. Each returns a primitive or a stored reference,
 * so zustand's equality check stops a re-render a drag would otherwise cause:
 * a component subscribing to `past` re-renders on every frame of a gizmo drag,
 * whose coalesced entry gets a new array each time.
 */
export const selectContent = (state: DocumentsState): SceneDoc => activeDocument(state).content;
export const selectSelection = (state: DocumentsState): readonly EntityId[] => activeDocument(state).selection;
export const selectStructureRevision = (state: DocumentsState): number => state.structureRevision;
export const selectComponentRevision = (state: DocumentsState): number => state.componentRevision;
/** The active document holds work its file does not. */
export const selectDirty = (state: DocumentsState): boolean => unsaved(activeDocument(state));
/** The scene's own edits are not on disk: what a revert of the scene would drop. */
export const selectSceneUnsaved = (state: DocumentsState): boolean => unsaved(state.scene);
/** Closing this window would lose something: what the dot, Save Scene and the main's close prompt ask. */
export const selectWindowUnsaved = (state: DocumentsState): boolean =>
  unsaved(state.scene) || state.prefabs.some(unsaved);
export const selectCanUndo = (state: DocumentsState): boolean => activeDocument(state).past.length > 0;
export const selectCanRedo = (state: DocumentsState): boolean => activeDocument(state).future.length > 0;
export const selectUndoLabel = (state: DocumentsState): string | null => activeDocument(state).past.at(-1)?.label ?? null;
export const selectRedoLabel = (state: DocumentsState): string | null => activeDocument(state).future[0]?.label ?? null;
export const selectPrefabOpen = (state: DocumentsState): boolean => state.prefabs.length > 0;
