import type { ViewportToolId, WorldOverlayId } from '@three-studio/core';
import type { RendererBackend } from '@three-studio/runtime';
import type { GizmoMode } from '../viewport/toolSurface';
import type { ReadonlyStore } from './store';

/*
 * The viewport service's state and every write to it, apart from the service
 * (`viewport.ts`), which also makes the viewport.
 *
 * The viewport is handed this: it reads the tools and the toggles each frame and
 * publishes its backend, its counters and its fallback light. Were it handed the
 * service, the types alone would close a loop — the service names the
 * viewport, which would name the service — which the architecture test refuses.
 */

/**
 * Which axes the gizmo's handles point along.
 *
 * It never decides where a transform is **stored** — that is relative to the
 * parent in all three, always, because that is the only thing an `Object3D`
 * holds. The space picks the frame you grab, not the frame you save in.
 *
 * `parent` is Blender's orientation of the same name, and it is the one that
 * needs no code of its own at the root: `SceneBinder` hangs a root entity from
 * a `Group` carrying no transform, so "the parent's axes" and "the world's
 * axes" are the same quaternion there.
 */
export type TransformSpace = 'world' | 'local' | 'parent';

/**
 * The order the button, the `X` key and the menu all walk.
 *
 * One list rather than a cycle written here and an order written in the
 * toolbar: the two would drift, and the drift would show up as a menu whose
 * rows are not the order the key visits them in.
 */
export const TRANSFORM_SPACES: readonly TransformSpace[] = ['world', 'local', 'parent'];
/** Whether the gizmo sits on the bounds centre or on the object's origin. */
export type PivotMode = 'center' | 'pivot';

/**
 * The counters the viewport publishes, on a timer rather than per frame, so
 * React re-renders a few times a second instead of sixty.
 */
export interface ViewportStats {
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  /** Metres per second of the editor fly camera, surfaced while navigating. */
  readonly flySpeed: number;
}

/** The edit view's state: nothing here is saved to the project file — that belongs to the scene document. */
export interface ViewportState extends ViewportStats {
  readonly backend: RendererBackend | null;
  /**
   * Non-null when the renderer failed to start, so the Viewport can explain why.
   *
   * The one failure that takes the whole view, because without a renderer there
   * is no view to keep. Written when the viewport could not be made and by
   * nothing else: a Play that threw used to write here too, and the Viewport
   * became "The renderer failed to start." for good — over a renderer that
   * worked, for a game that would have started at the next press. A failed Play
   * is said in a toast now, and the edit view stays.
   */
  readonly rendererError: string | null;
  /**
   * Whether the edit view is lighting the scene itself, because the document
   * names no light of its own.
   *
   * Said out loud rather than left to be found out. The pair `EditorViewport`
   * adds is editor-only, so the scene that looks lit here is black in Play and
   * in a build — a difference that is stated is not a divergence, and the same
   * difference discovered is what the complaint was about.
   */
  readonly fallbackLighting: boolean;
  /**
   * Whether time runs in the viewport while nothing is playing.
   *
   * Unreal's **Realtime**, Unity's **Effects ▸ Always Refresh**. Off by default,
   * so a scene sits still while it is being built and a moving surface is never
   * mistaken for a running game — see `viewport/timescale`.
   */
  readonly animated: boolean;
  /** The tool the edit view's pointer goes to: the kernel's Move until another is picked. */
  readonly tool: ViewportToolId;
  /** The handles the active tool asked for, or `null`: Select's, or no tool active. */
  readonly gizmo: GizmoMode | null;
  readonly transformSpace: TransformSpace;
  readonly pivotMode: PivotMode;
  readonly snapEnabled: boolean;
  /**
   * Markers on entities that draw nothing, and helpers on the selection. Unity's
   * Gizmos toggle, and off for the same reason: icons and cones over a scene
   * make an author unable to judge the lighting they are setting up.
   */
  readonly showGizmos: boolean;
  /**
   * The ground grid, the edit view's own. Blender's Floor overlay: on until
   * the author wants to see the scene with nothing of the editor's laid over it.
   * Only the view changes; the scene file never hears of it.
   */
  readonly showGrid: boolean;
  /**
   * The counters at the top right of the Viewport — backend, frame rate, draw
   * calls, triangles. Blender's Statistics overlay, and on by default because
   * that box has always been there.
   */
  readonly showStats: boolean;
  /**
   * The world overlays laid over the running game — Rapier's debug view, a
   * module's. None at start, as Unity's Game view starts with its gizmos off:
   * lines cover the game being played. Kept from one Play to the next while
   * the window is open.
   */
  readonly overlays: ReadonlySet<WorldOverlayId>;
}

/** The viewport service but for the viewport it makes: the edit view's state, its tools and toggles. */
export interface ViewportStateService {
  readonly store: ReadonlyStore<ViewportState>;
  setTool(tool: ViewportToolId): void;
  /** The active tool's, through the view's surface. */
  setGizmo(mode: GizmoMode | null): void;
  /** Steps to the next space in `TRANSFORM_SPACES`, wrapping. */
  cycleTransformSpace(): void;
  setTransformSpace(space: TransformSpace): void;
  togglePivotMode(): void;
  toggleSnap(): void;
  toggleGizmos(): void;
  toggleGrid(): void;
  toggleStats(): void;
  /** Shows a world overlay over the game, or hides it. */
  toggleOverlay(id: WorldOverlayId): void;
  toggleAnimated(): void;
  /** The viewport's: the backend its renderer started on. */
  setBackend(backend: RendererBackend): void;
  /** The viewport's: its counters, a few times a second. */
  setStats(stats: ViewportStats): void;
  /** The viewport's: whether it lights a scene that names no light. */
  setFallbackLighting(on: boolean): void;
}
