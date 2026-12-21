import type { EntityId } from '@three-studio/core';
import type { Group, PerspectiveCamera, Vector3 } from 'three/webgpu';

/*
 * The edit view as a tool sees it, and what a tool answers.
 *
 * Below the services: the viewport implements the surface and calls the
 * handlers, and its service keeps the gizmo's mode, so neither may import what
 * a tool is (`tools/tool.ts`), which takes the services.
 */

/** Which handles the gizmo shows: three's names for them. */
export type GizmoMode = 'translate' | 'rotate' | 'scale';

/**
 * What a tool reads of a pointer event: structural, as `bindingOf` reads a
 * key, so a test needs no DOM. A pen's pressure too.
 */
export type ToolPointer = Pick<
  PointerEvent,
  'clientX' | 'clientY' | 'button' | 'buttons' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'pressure' | 'pointerType'
>;

/** Where the pointer meets the scene, in world space. */
export interface SurfaceHit {
  readonly point: Vector3;
  /** Which way the surface faces there. */
  readonly normal: Vector3;
  /** What a click there would select, or `null`: nothing pickable owns that surface. */
  readonly entityId: EntityId | null;
}

export interface ToolSurface {
  readonly camera: PerspectiveCamera;
  /** The gizmo on the transformable selection, in this mode, until the tool is left; `null` for none. */
  setGizmo(mode: GizmoMode | null): void;
  /** What a click there selects, as the view picks: a marker first, never a locked entity. */
  pick(pointer: ToolPointer): EntityId | null;
  /** The first visible surface under the pointer: where a brush lands, and which way it faces. */
  hit(pointer: ToolPointer): SurfaceHit | null;
  /** A group of the edit view's scene for what the tool draws (a brush's ring); emptied when it is left. */
  readonly drawing: Group;
}

export interface ToolHandlers {
  /** A left press neither the camera nor the gizmo's handles took; the moves and the release that follow are the tool's. */
  press?(pointer: ToolPointer): void;
  /** The pointer moved: during the tool's press, or hovering the view with nothing held. */
  move?(pointer: ToolPointer): void;
  /** The press ended: released anywhere, or `cancelled` (`pointercancel`, a capture lost, Play pressed meanwhile). */
  release?(pointer: ToolPointer, cancelled: boolean): void;
  /** Each frame the edit view is drawn, with the wall-clock delta: a brush that acts while held still. */
  frame?(delta: number): void;
  /** The tool is left: it frees what it made. */
  dispose?(): void;
}

/** The tool the view hands its pointer to, and what it does when the tool's code throws. */
export interface ActiveTool {
  readonly handlers: ToolHandlers;
  /** The tool threw: said, and the tool set aside. Called once; the view stops calling the tool. */
  fault(error: unknown): void;
}
