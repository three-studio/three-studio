import { fixedId } from '../ids';
import { EDITOR_CATEGORY } from './categories';
import { defineSetting, type Setting } from './setting';

/*
 * The editor's own settings: this person's, on this computer, in Three
 * Studio's `settings.json` — never in a project, which others open with their
 * own habits. Their defaults may change between releases: nothing persisted
 * depends on them.
 */

/** A step of zero would leave three's handles dividing by it. */
const positive = (step: number): string | null => (step > 0 ? null : 'must be more than zero');

/** How far a dragged handle moves at a time while Snap is on, in metres. */
export const editorSnapMove = defineSetting({
  id: fixedId('setting', 'editor.snap.move'),
  scope: 'application',
  category: EDITOR_CATEGORY,
  section: 'Snapping',
  field: { type: 'number', label: 'Move', default: 0.5, min: 0.001, step: 0.05 },
  problem: positive,
});

export const editorSnapRotate = defineSetting({
  id: fixedId('setting', 'editor.snap.rotate'),
  scope: 'application',
  category: EDITOR_CATEGORY,
  section: 'Snapping',
  field: { type: 'number', label: 'Rotate', default: Math.PI / 12, min: 0.001, unit: 'radians' },
  problem: positive,
});

export const editorSnapScale = defineSetting({
  id: fixedId('setting', 'editor.snap.scale'),
  scope: 'application',
  category: EDITOR_CATEGORY,
  section: 'Snapping',
  field: { type: 'number', label: 'Scale', default: 0.1, min: 0.001, step: 0.05 },
  problem: positive,
});

/**
 * What the window's asset cache keeps of the files nothing holds any more, in
 * MiB. An undo of a delete, or Stop then Play again, then finds a common model
 * where it was, with no reload; a model bigger than this is freed at once, so
 * that one huge file does not sit in memory for the rest of the session.
 */
export const editorAssetCacheIdleBudget = defineSetting({
  id: fixedId('setting', 'editor.assetCache.idleBudget'),
  scope: 'application',
  category: EDITOR_CATEGORY,
  section: 'Memory',
  hint: 'What the editor keeps of the files no scene holds, so that an undo or Play finds them loaded.',
  field: { type: 'number', label: 'Idle asset budget (MiB)', default: 256, min: 0, step: 16 },
  problem: (mebibytes) => (mebibytes >= 0 ? null : 'cannot be negative'),
});

export const EDITOR_SETTINGS: readonly Setting<unknown>[] = [
  editorSnapMove,
  editorSnapRotate,
  editorSnapScale,
  editorAssetCacheIdleBudget,
];
