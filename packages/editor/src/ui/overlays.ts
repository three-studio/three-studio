import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

/**
 * What kind of surface is open, for the rules that differ between them.
 *
 * A `modal` owns the whole window until it is answered; a `popover` — a menu, an
 * asset picker — is dismissed by the next click anywhere. Both take the keyboard
 * off the window, which is why they share a stack rather than having one each.
 */
export type OverlayKind = 'modal' | 'popover';

export interface Overlay {
  readonly id: string;
  readonly kind: OverlayKind;
  /** Called when this surface is the topmost and Escape is pressed. */
  readonly close: () => void;
}

/**
 * Every surface currently covering a window.
 *
 * The editor's shortcuts are window-level on purpose — Cmd+Z and the tool keys
 * work wherever the cursor is, as they do in Unity and Blender. That is right
 * until something opens on top, and then there was nothing to consult: typing in
 * the import dialog and pressing Cmd+Z undid an edit in the scene behind it,
 * Escape closed the dialog *and* cleared the selection, and Delete removed the
 * entity that happened to be selected.
 *
 * Focus alone cannot answer it. Tweakpane hands focus back to the body once a
 * field is committed, and a button in a dialog was never a text field to begin
 * with — so "is the user typing" and "is this key mine" are different questions.
 * This answers the second one.
 *
 * One per window, made by its root: the stack was a module's store, which tied
 * every surface of the kit to the editor's state and made a second window in one
 * page share the first one's. Code outside React — the viewport, a Tweakpane
 * control — is handed the window's stack by the component that makes it.
 */
export interface OverlayStack {
  /** Puts a surface on top. An entry with the same id is replaced, then put on top. */
  open(overlay: Overlay): void;
  /** Takes a surface off, wherever it is; a surface that is not open is ignored. */
  close(id: string): void;
  /** The surface on top, or `null` when the window is uncovered. */
  top(): Overlay | null;
  /** Whether any surface — of that kind, if one is named — covers the window. */
  covers(kind?: OverlayKind): boolean;
  /** Called after each change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export function createOverlayStack(): OverlayStack {
  // In the order they opened: the last one is the one on top.
  let entries: readonly Overlay[] = [];
  const listeners = new Set<() => void>();
  const changed = (next: readonly Overlay[]): void => {
    entries = next;
    for (const listener of listeners) listener();
  };
  return {
    open(overlay) {
      // Replacing rather than stacking a second copy: React strict mode mounts
      // twice in development, and an effect that opened without closing would
      // leave a surface behind that nothing can ever pop.
      changed([...entries.filter((open) => open.id !== overlay.id), overlay]);
    },
    close(id) {
      if (entries.some((open) => open.id === id)) changed(entries.filter((open) => open.id !== id));
    },
    top: () => entries[entries.length - 1] ?? null,
    covers(kind) {
      // A loop, not `some` with a closure: the viewport asks this every frame.
      for (const open of entries) if (kind === undefined || open.kind === kind) return true;
      return false;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const OverlayContext = createContext<OverlayStack | null>(null);

/** Hands the window's stack to every surface under it. */
export function OverlayProvider({ stack, children }: { stack: OverlayStack; children: ReactNode }): ReactNode {
  return createElement(OverlayContext.Provider, { value: stack }, children);
}

/** The window's stack. Throws outside an `OverlayProvider`: a surface the stack cannot see would leave the shortcuts on. */
export function useOverlayStack(): OverlayStack {
  const stack = useContext(OverlayContext);
  if (stack === null) throw new Error('useOverlayStack: no OverlayProvider above this component');
  return stack;
}

/**
 * Declares that this component is covering the window while it is mounted.
 *
 * One line per surface, and the surface no longer has to know anything about
 * shortcuts: it says it is there, and the keyboard layer draws its own
 * conclusions. `onClose` is read through a ref so a caller passing an inline
 * arrow does not re-open the overlay on every render — which would push it back
 * to the top of the stack and steal Escape from whatever opened above it.
 *
 * @param active False while the component is mounted but showing nothing — a
 *   prompt is always in the tree and renders only when asked. A hook cannot be
 *   called conditionally, so the condition comes in as an argument.
 * @returns Whether this surface is on top, asked when an event arrives rather
 *   than subscribed to: what matters is the stack at the moment of the click.
 */
export function useOverlay(kind: OverlayKind, onClose: () => void, active = true): () => boolean {
  const stack = useOverlayStack();
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!active) return;
    stack.open({ id, kind, close: () => close.current() });
    return () => stack.close(id);
  }, [stack, id, kind, active]);

  return useCallback(() => stack.top()?.id === id, [stack, id]);
}

/** Whether a surface of that kind covers the window, re-rendering when the answer changes. */
export function useCovered(kind: OverlayKind): boolean {
  const stack = useOverlayStack();
  return useSyncExternalStore(stack.subscribe, () => stack.covers(kind));
}
