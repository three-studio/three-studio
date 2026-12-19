import type { AssetId, AssetKind, EntityId, PrefabDoc } from '@three-studio/core';
import type { Patch } from 'immer';

/*
 * The undo stack, and what one user action is.
 *
 * Apart from the documents service. What is here is everything that can be
 * decided without touching a document: what an entry holds, when two edits are
 * one gesture, and how a drag of six hundred patches becomes one. Applying an
 * entry is the documents service's, because that is where the content and the
 * selection live.
 */

const HISTORY_LIMIT = 200;

/**
 * A write to a file other than the document's that belongs to an undo step:
 * what the file held before the step, and what the step left in it.
 *
 * Material assets are the reason: they are files, shared by many entities, so
 * editing one changes nothing in the scene — but it is still an edit the user
 * made and expects Cmd+Z to take back. Rather than a second history stack that
 * would interleave wrongly with the first, such a write rides in the same
 * entry.
 *
 * Data rather than a pair of callbacks, because a file is not the document's:
 * Prefab Mode, another window or the Project panel may change it after the
 * step. A callback could only write blindly over that; with both sides in hand,
 * an undo writes `before` only where the file still holds `after`, and a redo
 * the other way round.
 *
 * `null` is a prefab with no file: undoing Create Prefab removes it, and redoing
 * it writes it again under the same id.
 */
export type FileWrite =
  | {
      readonly kind: 'values';
      readonly asset: AssetId;
      readonly assetKind: AssetKind;
      readonly before: object;
      readonly after: object;
    }
  | {
      readonly kind: 'prefab';
      readonly asset: AssetId;
      readonly before: PrefabDoc | null;
      readonly after: PrefabDoc | null;
    };

/**
 * One user action, whole.
 *
 * `selectionBefore` and `selectionAfter` are not optional, and that is the point:
 * an optional field is a field somebody forgets, which is exactly how undo used
 * to leave the gizmo pointing at an entity it had just deleted: the selection
 * was set after the edit, so no entry described it and undo could not take it
 * back.
 */
export interface HistoryEntry {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  selectionBefore: readonly EntityId[];
  selectionAfter: readonly EntityId[];
  /** Non-null while the entry may absorb further edits from the same gesture. */
  coalesceKey: string | null;
  /** Empty for most entries. */
  writes: readonly FileWrite[];
}

/**
 * Collapses repeated writes to the same path down to one.
 *
 * A ten-second drag at 60fps leaves ~600 patch/inverse pairs in a single
 * coalesced entry, none of which will ever be reduced. Each frame overwrites
 * the same `transform.position`, so all but one of them are dead weight — kept
 * in memory, walked by `affectedEntities`, and copied on every subsequent
 * mutation of the gesture.
 *
 * The surviving patch keeps the **position of the first** and the **value of the
 * last**, which is correct for both directions: applied in order, the last
 * writer to a path wins, and an inverse array is stored oldest-last, so its last
 * occurrence is the oldest value — the one an undo must land on.
 *
 * Only when every patch is a `replace`. An `add` or a `remove` on an array moves
 * the indices its neighbours refer to, so reordering around one changes what the
 * patches mean. A drag produces nothing but `replace`, which is the case this is
 * for; anything else is left exactly as it came.
 */
function compact(patches: Patch[]): Patch[] {
  if (patches.length < 2) return patches;
  if (!patches.every((patch) => patch.op === 'replace')) return patches;

  const out: Patch[] = [];
  const seen = new Map<string, number>();
  for (const patch of patches) {
    const key = patch.path.join('\u0000');
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, out.length);
      out.push(patch);
    } else {
      out[at] = patch;
    }
  }
  return out;
}

/** An edit as `mutate` hands it over, before the stack has decided anything. */
export interface NewEntry {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  selectionBefore: readonly EntityId[];
  selectionAfter: readonly EntityId[];
  coalesceKey: string | null;
  writes: readonly FileWrite[];
}

/**
 * The stack after one edit.
 *
 * Coalescing is decided here rather than by the caller because it is a question
 * about the stack: does the last entry still belong to the gesture this edit is
 * part of. A drag or a slider scrub shares a key across hundreds of mutations
 * and has to come back as one Cmd+Z.
 *
 * An entry with writes never coalesces, nor does an edit with writes join the
 * one before: a merged entry would take back one gesture's file with
 * another's edits. No gesture both coalesces and writes a file.
 */
export function pushEdit(past: readonly HistoryEntry[], edit: NewEntry): HistoryEntry[] {
  const previous = past.at(-1);
  const canCoalesce =
    edit.coalesceKey !== null &&
    previous !== undefined &&
    previous.coalesceKey === edit.coalesceKey &&
    previous.writes.length === 0 &&
    edit.writes.length === 0;

  const entry: HistoryEntry = canCoalesce
    ? {
        label: previous.label,
        patches: compact([...previous.patches, ...edit.patches]),
        // Inverse patches undo in reverse order, so the older ones go last.
        inverse: compact([...edit.inverse, ...previous.inverse]),
        // The gesture began where the first mutation of it began: one undo has
        // to reach the start of the drag, not its second frame.
        selectionBefore: previous.selectionBefore,
        selectionAfter: edit.selectionAfter,
        coalesceKey: edit.coalesceKey,
        writes: [],
      }
    : { ...edit, patches: [...edit.patches], inverse: [...edit.inverse] };

  const grown = canCoalesce ? [...past.slice(0, -1), entry] : [...past, entry];
  return grown.length > HISTORY_LIMIT ? grown.slice(grown.length - HISTORY_LIMIT) : grown;
}
