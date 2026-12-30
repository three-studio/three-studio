import { isRecord, type SceneDoc } from '@three-studio/core';
import type { TpPluginBundle } from '@tweakpane/core';
import { FolderApi, Pane, type BladeApi } from 'tweakpane';
import { declaredControl } from './declaredFields';
import type { BoundSpec } from './fields';

/** Tweakpane binds to mutable plain objects, so each field gets its own. */
export interface Holder {
  value: unknown;
}

/** A control and the way to pull its value back out of the source of truth. */
export interface BoundField {
  holder: Holder;
  read: () => unknown;
}

/**
 * How one bound row reaches its value.
 *
 * The only thing that differs between an entity pane, the scene pane and the
 * import dialog's settings pane: same controls, same coalescing, same refresh,
 * different reader and writer.
 */
export interface FieldIO {
  read: () => unknown;
  /**
   * @param last True on the last event of a gesture — a slider released, a
   *   text field blurred.
   * @param generation New when a gesture ends; part of the coalesce key, so
   *   one drag is one undo entry and the next drag is another.
   */
  write: (value: unknown, context: { last: boolean; generation: string }) => void;
}

/**
 * A gesture's key, unique across every binder.
 *
 * A pane is rebuilt whenever the list of its rows changes — choosing a
 * collider's Shape rebuilds it with the rows of the new kind — and a binder that
 * counted from zero gave the first gesture on the new pane the coalesce key of
 * the first one on the old: five kinds chosen one after another were one undo
 * step. A random id rather than a count shared by every binder, which would be
 * a module's state; one per gesture, not per frame.
 */
const newGesture = (): string => crypto.randomUUID();

/**
 * A Tweakpane pane and the rows bound to it, kept in step with a source of
 * truth that is not the pane.
 *
 * It owns the three pieces of state that every such pane needs and that are
 * easy to get wrong: which rows to re-read on `refresh()`, whether a `change`
 * event is the user or the refresh talking back, and the gesture counter the
 * coalescing keys are built from.
 */
export class PaneBinder {
  readonly pane: Pane;
  private readonly fields: BoundField[] = [];
  /** The rows `setReadOnly` leaves enabled: see `leaveEnabled`. */
  private readonly leftEnabled = new Set<BladeApi>();
  /** Moved on when a gesture ends so the next one opens a new undo entry. */
  private gestures = newGesture();
  /** True while a change originates from this pane, to suppress self-refresh. */
  private writing = false;
  /** True while pulling values in from the source; see `edit`. */
  private pulling = false;
  /**
   * True once the pane is gone, and the reason this flag exists at all.
   *
   * `pane.dispose()` takes the DOM away; it does **not** take away the listeners
   * Tweakpane put on the *document* when a drag started — those live until the
   * mouse comes back up (`@tweakpane/core` `pointer-handler.js:52`). So a pane
   * disposed mid-drag goes on receiving `mousemove` and `mouseup`, computes a
   * position against an element that is no longer in the layout, and writes what
   * it finds there into the document.
   *
   * What it finds there is `NaN`: `getBoundingClientRect()` on a detached
   * element is all zeros, and the slider maps the pointer with
   * `mapRange(x, 0, width, min, max)`, which is `0 / 0` when the width is zero.
   */
  private disposed = false;

  /**
   * @param plugins Tweakpane controls this pane may need, built by whoever owns
   *   it. The asset slot is one, and it needs an import dialog and a dock —
   *   neither of which a binder should know how to reach. An import settings
   *   pane passes none: an importer declares no asset slot.
   * @param scene The scene a row's choices are read from — the entities an
   *   entity row lists —, at the moment the row is built. As it is drawn: a value
   *   its row does not list shows as the first choice, so a rope tied to a crate
   *   a prefab instance holds would read as tied to nothing.
   */
  constructor(
    container: HTMLElement,
    plugins: readonly TpPluginBundle[],
    private readonly scene: () => SceneDoc,
  ) {
    this.pane = new Pane({ container });
    for (const plugin of plugins) this.pane.registerPlugin(plugin);
  }

  /** True while `refresh()` is running: a change now is the source talking back. */
  get refreshing(): boolean {
    return this.pulling;
  }

  get generation(): string {
    return this.gestures;
  }

  endGesture(): void {
    this.gestures = newGesture();
  }

  /** Registers a hand-rolled binding so `refresh()` re-reads it too. */
  track(holder: Holder, read: () => unknown): void {
    this.fields.push({ holder, read });
  }

  /**
   * One control, wired to whatever `io` says its value is. A row of a tunable
   * field (`spec.tunable`) is left enabled while the game runs, when every
   * other control is greyed.
   */
  bind(folder: FolderApi | Pane, spec: BoundSpec, io: FieldIO): void {
    // What the declared type decides, which the row may still override: a
    // `vec3` converts because it is a vec3, but a row is free to say something
    // else about how its value reaches the control.
    const declared = declaredControl(spec);
    const toModel = spec.toModel ?? declared.toModel;
    const fromModel = spec.fromModel ?? declared.fromModel;

    const read = () => {
      const raw = io.read();
      return toModel ? toModel(raw) : raw;
    };

    // A field whose value is missing must cost that field, not the panel.
    // Tweakpane has no control for `undefined` and throws "No matching
    // controller", which the error boundary turns into a blank Inspector; and a
    // converter reading a shape that is not there throws before that even. Data
    // written before a property existed is migrated on load — this is the belt
    // to those braces.
    let initial: unknown;
    try {
      initial = read();
    } catch (cause) {
      console.warn(`[inspector] could not read ${spec.path.join('.')}; field skipped.`, cause);
      return;
    }
    if (initial === undefined) {
      console.warn(`[inspector] no value at ${spec.path.join('.')}; field skipped.`);
      return;
    }

    const holder: Holder = { value: initial };

    // Computed at build time so a dropdown lists the scripts, entities or
    // assets that exist right now, not whatever existed when the schema loaded.
    const provider = spec.optionsProvider ?? declared.optionsProvider;
    const dynamicOptions = provider?.(this.scene());
    const params = {
      label: spec.label,
      ...numeric({ ...declared.params, ...spec.params }),
      ...(dynamicOptions ? { options: dynamicOptions } : {}),
    };

    const blade = folder.addBinding(holder, 'value', params);
    if (spec.tunable === true) this.leaveEnabled(blade);
    blade.on('change', (event) => {
      // A change raised by `refresh()` is the source talking back, not the
      // user; acting on it would also bump the coalescing generation.
      if (this.pulling) return;
      // A pane that has been taken down has nothing left to say. See `disposed`.
      if (this.disposed) return;

      const value = fromModel ? fromModel(event.value) : event.value;
      // Belt to the brace above, and a rule worth stating on its own: no field
      // in this editor has a use for `NaN` or an infinity. A number that is not
      // one is a control that has lost its footing — a detached slider, a text
      // field mid-edit — and writing it would put a value in the document that
      // every later comparison answers `false` to, silently.
      if (typeof value === 'number' && !Number.isFinite(value)) return;
      io.write(value, { last: event.last, generation: this.gestures });
      if (event.last) this.endGesture();
    });

    this.track(holder, read);
  }

  /**
   * Leaves a row in use while the game runs, when `setReadOnly` greys the
   * others: one that writes nothing of the document, which the lock is about.
   * A tunable field's, which tunes the running game, or a button that selects.
   */
  leaveEnabled(blade: BladeApi): void {
    this.leftEnabled.add(blade);
  }

  /**
   * Runs an edit that came from the user touching a control.
   *
   * Tweakpane's `refresh()` re-reads the bound object and emits `change`
   * whenever the value moved, so a gizmo drag bounces back through here as a
   * second edit carrying the inspector's coalesce key. The two keys then
   * alternate, coalescing never matches, and a single drag leaves one undo
   * entry per frame. Ignoring changes raised during a refresh is what keeps a
   * drag a single step.
   */
  edit(action: () => void): void {
    if (this.pulling) return;
    this.writing = true;
    try {
      action();
    } finally {
      this.writing = false;
    }
  }

  /**
   * Greys every control of the pane, or gives them back: the game is running,
   * and nothing edits the scene until Stop.
   *
   * The leaves only. A disabled folder disables everything under it through
   * Tweakpane's own state, its title button included, so a section folded at
   * the press could no longer be opened and its values no longer read. The walk
   * therefore goes into every container and disables what is not one — fields,
   * asset slots, buttons, monitors. And a disabled blade takes no pointer at all
   * (`.tp-v-disabled { pointer-events: none }`), so a greyed slider cannot be
   * dragged by its knob either.
   */
  setReadOnly(readOnly: boolean): void {
    const walk = (blades: readonly BladeApi[]): void => {
      for (const blade of blades) {
        if (blade instanceof FolderApi) walk(blade.children);
        else blade.disabled = readOnly && !this.leftEnabled.has(blade);
      }
    };
    walk(this.pane.children);
  }

  refresh(): void {
    if (this.writing) return;
    this.pulling = true;
    try {
      for (const field of this.fields) field.holder.value = field.read();
      this.pane.refresh();
    } finally {
      this.pulling = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pane.dispose();
  }
}

/**
 * Turns a declared `step` into drag feel rather than a grid values snap to.
 *
 * Tweakpane's `step` quantises *everything*, including what you type: with the
 * tiling field's `step: 0.1`, typing 0.025 stored -5.5e-17 and showed "-0.0";
 * with the offset field's 0.01 it became 0.03. A step is a statement about how
 * fast a drag should move, not about which values are allowed to exist.
 *
 * So a fractional step becomes `pointerScale` — the same number, now units per
 * pixel of drag — and the field accepts whatever is typed. A whole step is left
 * alone, because a field like "segments" really does only take integers.
 *
 * The default display rounds to two decimals, which would show a stored 0.025
 * as "0.03" and make a correct value look wrong. `format` widens it to the
 * precision the step implies, without trailing zeros.
 */
export function numeric(params: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!params) return {};

  // `x` and `y` blocks of a point2d carry their own step, so they recurse.
  const axes: Record<string, unknown> = {};
  for (const axis of ['x', 'y', 'z'] as const) {
    const declared = params[axis];
    if (isRecord(declared)) axes[axis] = numeric(declared);
  }

  const step = params['step'];
  if (typeof step !== 'number' || Number.isInteger(step)) {
    return { ...params, ...axes };
  }

  const { step: _dropped, ...rest } = params;
  return { ...rest, ...axes, pointerScale: step, format: decimalsFor(step) };
}

/** Shows as many decimals as the step implies, and no trailing zeros. */
function decimalsFor(step: number): (value: number) => string {
  // One digit finer than the step, so a value nudged off the grid still reads
  // as itself rather than as its neighbour.
  const digits = Math.min(6, Math.max(2, Math.ceil(-Math.log10(step)) + 1));
  return (value: number) => {
    const text = value.toFixed(digits);
    return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
  };
}
