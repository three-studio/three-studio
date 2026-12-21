import type { FlyControls } from './FlyControls';
import type { GizmoController } from './GizmoController';
import type { ActiveTool, ToolPointer } from './toolSurface';

/**
 * What a pointer event has to consult, read **at event time**.
 *
 * Not values, because none of them exists yet when this is built. The
 * arbitration listener has to be registered on the canvas before `FlyControls`
 * and `TransformControls` register theirs — listeners on one element run in
 * registration order, and that order is the whole of how the arbitration
 * arbitrates — so the viewport hands over an object whose fields it is still in
 * the middle of filling in. They are all set long before a pointer moves.
 */
export interface InputSubjects {
  readonly controls: Pick<FlyControls, 'setEnabled'>;
  readonly gizmo: Pick<GizmoController, 'isEngaged' | 'setEnabled'>;
  /**
   * Whether the view's pointer is the editor's: `viewState`'s `input`. It
   * leaves at the press of Play, not when the game arrives, and comes back at
   * Stop.
   */
  readonly editorInput: boolean;
  /** The tool the pointer goes to once the camera and the handles have passed on it, or `null`. */
  readonly tool: ActiveTool | null;
}

/** Where the listeners go: the edit canvas, or the window. Structural, so a test hands it an `EventTarget`. */
type Listened = Pick<HTMLElement, 'addEventListener'>;

/**
 * Who gets the pointer: the camera, the gizmo, or the tool.
 *
 * Three parties want the same press and only one may have it, and the rules are
 * not symmetric — a press on a handle must not also fly the camera, a press
 * with Alt must not touch the handles, and a release has to unlatch both
 * wherever it lands. The tool hears what the other two leave: the click that
 * selects is a tool's (`selectOnClick`), so a painting tool's click can paint
 * instead.
 */
export class ViewportInput {
  /**
   * Removes every listener this puts on the canvas and the window.
   *
   * A signal rather than four stored handlers: the four below were installed as
   * anonymous closures and never removed, which is invisible while the canvas
   * is a singleton and a leak the moment it is not.
   */
  private readonly listeners = new AbortController();

  /** Whether a press is the tool's, from it to its release: its moves and its end go to the tool. */
  private toolPressed = false;

  /**
   * True from the press that starts a camera move until its release.
   *
   * The gizmo is switched off for the whole gesture, not just while
   * `isNavigating` is true: pan and orbit never set that flag, and the frame
   * loop would hand the handles back mid-drag. Read by the frame loop, which is
   * why it is public.
   */
  navigating = false;

  constructor(
    private readonly canvas: Listened,
    private readonly subjects: InputSubjects,
  ) {
    this.installPointerArbitration();
  }

  /**
   * The tool's listeners, installed after the camera and the gizmo have theirs.
   *
   * Separate from the constructor for the same reason the arbitration is in it:
   * registration order is the arbitration, and this one has to come last — a
   * press is the tool's only once the gizmo's listener has said whether a
   * handle took it.
   */
  installTool(): void {
    this.installToolHandlers();
  }

  dispose(): void {
    this.listeners.abort();
  }

  /**
   * Decides who owns a press, before either library sees it.
   *
   * Registered first, and that is the whole point: on the target element every
   * listener runs in registration order regardless of the capture flag, so this
   * only arbitrates if it is installed before `FlyControls` and
   * `TransformControls`. It used to be installed last, and the comment claiming
   * otherwise was simply wrong.
   *
   * What it cost: right-dragging to fly with something selected threw
   * `InvalidStateError: Failed to execute 'setPointerCapture'`. FlyControls
   * claimed the pointer and asked for the lock; `TransformControls` then ran on
   * the same press, saw `document.pointerLockElement` still null — the request
   * is asynchronous — and captured a pointer the browser had already retired
   * for the lock transition.
   */
  private installPointerArbitration(): void {
    const { signal } = this.listeners;

    this.canvas.addEventListener(
      'pointerdown',
      (event) => {
        if (!this.subjects.editorInput) return;

        // Right, middle and Alt+left move the camera. The gizmo has no business
        // with any of them, and letting it capture the pointer is what threw.
        this.navigating =
          event.button === 2 || event.button === 1 || (event.button === 0 && event.altKey);
        if (this.navigating) this.subjects.gizmo.setEnabled(false);

        // The other direction: a press that starts on a gizmo handle must not
        // also move the camera.
        this.subjects.controls.setEnabled(!this.subjects.gizmo.isEngaged);
      },
      { signal },
    );

    /**
     * The press latches `navigating` and may switch the camera off; only this
     * unlatches both, so it has to run for every way a press can end.
     *
     * It used to listen on the canvas, which is not where a release
     * necessarily lands: dockview parks each panel in its own render overlay
     * and reparents it, and a reparent drops the pointer capture that was
     * bringing the release back. A release the canvas never saw left the
     * camera disabled and the gizmo hidden with no path back — the state the
     * user could only clear by closing the Viewport.
     *
     * And only while the pointer is the editor's. On the window, a release is
     * every release: a click on the toolbar's Pause during a start used to
     * switch the camera back on under the edit image, for the next press on it
     * to fly.
     */
    const endGesture = () => {
      this.navigating = false;
      if (this.subjects.editorInput) this.subjects.controls.setEnabled(true);
    };
    window.addEventListener('pointerup', endGesture, { signal });
    window.addEventListener('pointercancel', endGesture, { signal });
    this.canvas.addEventListener('lostpointercapture', endGesture, { signal });
  }

  /**
   * The tool's press, its moves and its release; the hover between presses.
   *
   * A left press without Alt that no handle took is the tool's, and so is
   * everything until it ends, heard on the window for the reason `endGesture`
   * gives. Each call is written in place, its `try` with it: a hover is heard
   * at every move of the pointer, and nothing is allocated on the way.
   */
  private installToolHandlers(): void {
    const { signal } = this.listeners;
    const subjects = this.subjects;

    this.canvas.addEventListener(
      'pointerdown',
      (event) => {
        const tool = subjects.tool;
        if (tool === null || !subjects.editorInput) return;
        if (event.button !== 0 || event.altKey || subjects.gizmo.isEngaged) return;
        this.toolPressed = true;
        try {
          tool.handlers.press?.(event);
        } catch (error) {
          this.toolPressed = false;
          tool.fault(error);
        }
      },
      { signal },
    );

    // Hovering: nothing held, over the edit canvas. During the tool's press the
    // window's listener below hears the moves instead, wherever they go.
    this.canvas.addEventListener(
      'pointermove',
      (event) => {
        const tool = subjects.tool;
        if (tool === null || this.toolPressed || event.buttons !== 0 || this.navigating || !subjects.editorInput) return;
        if (tool.handlers.move === undefined) return;
        try {
          tool.handlers.move(event);
        } catch (error) {
          tool.fault(error);
        }
      },
      { signal },
    );

    window.addEventListener(
      'pointermove',
      (event) => {
        const tool = subjects.tool;
        if (tool === null || !this.toolPressed) return;
        try {
          tool.handlers.move?.(event);
        } catch (error) {
          this.toolPressed = false;
          tool.fault(error);
        }
      },
      { signal },
    );

    /*
     * The end of the tool's press, however it ends. A release after Play was
     * pressed is a cancel: the stroke ends, and the click that selects selects
     * nothing — the camera's pointer capture brings that release back here.
     */
    const end = (event: ToolPointer, cancelled: boolean) => {
      const tool = subjects.tool;
      if (!this.toolPressed) return;
      this.toolPressed = false;
      if (tool === null) return;
      try {
        tool.handlers.release?.(event, cancelled || !subjects.editorInput);
      } catch (error) {
        tool.fault(error);
      }
    };
    window.addEventListener('pointerup', (event) => end(event, false), { signal });
    window.addEventListener('pointercancel', (event) => end(event, true), { signal });
    this.canvas.addEventListener('lostpointercapture', (event) => end(event, true), { signal });
  }
}
