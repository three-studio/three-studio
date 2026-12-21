import type { ViewportToolId } from '@three-studio/core';
import type { RuntimeRegistries } from '@three-studio/runtime';
import type { Icon } from '@three-studio/ui';
import type { ComponentType } from 'react';
import { selectSelection } from '../services/documents';
import type { EditorServices } from '../services/services';
import type { ToolHandlers, ToolPointer, ToolSurface } from '../viewport/toolSurface';

/*
 * A viewport tool: behaviour the edit view's pointer is handed to. What
 * painting assets or trees, sculpting terrain or a plugin's tool needs —
 * Unity's `EditorTool`, Godot's `_forward_3d_gui_input` — and what the kernel's
 * four go through as well: three set the gizmo's mode, all four select on a
 * click.
 *
 * Above the services: a tool writes through them, so it is imported by
 * `registries.ts`, the views, `activate.ts` and tests only. The viewport sees
 * the handlers a tool returns, never the tool.
 */

/** The edit view as a tool is handed it: the surface, and the window's services and registries to write through. */
export interface ToolView extends ToolSurface {
  readonly services: EditorServices;
  readonly registries: RuntimeRegistries;
}

export interface ViewportTool {
  readonly id: ViewportToolId;
  readonly label: string;
  readonly icon: Icon;
  /** The key that picks it, by position (`KeyboardEvent.code`): under the same finger on every layout. */
  readonly key?: string;
  /** What the edit toolbar shows after the tool group while it is the tool. */
  readonly options?: ComponentType;
  /** Called when it becomes the view's tool, while the Viewport shows; what it returns hears the view until it is left. */
  activate(view: ToolView): ToolHandlers;
}

/** How far a press may travel and still be a click, in pixels: past it, it was a drag. */
const CLICK_SLOP = 4;

/**
 * The click that selects: a press and a release within 4 px — the pick alone,
 * Shift, Cmd or Ctrl toggling it, empty space clearing. A drag selects
 * nothing: a handle's drag is the gizmo's and never reaches a tool, and a
 * camera's never starts as the tool's press.
 *
 * What it reads of the press it keeps itself. A painting tool does not take
 * it: its click paints, and never deselects.
 */
export function selectOnClick(view: ToolView): ToolHandlers {
  let pressedAt: { readonly x: number; readonly y: number } | null = null;
  const select = (pointer: ToolPointer): void => {
    const { documents } = view.services;
    const entityId = view.pick(pointer);
    if (entityId === null) {
      documents.select([]);
    } else if (pointer.shiftKey || pointer.metaKey || pointer.ctrlKey) {
      const selection = selectSelection(documents.store.getState());
      documents.select(
        selection.includes(entityId) ? selection.filter((id) => id !== entityId) : [...selection, entityId],
      );
    } else {
      documents.select([entityId]);
    }
  };
  return {
    press: (pointer) => {
      pressedAt = { x: pointer.clientX, y: pointer.clientY };
    },
    release: (pointer, cancelled) => {
      const at = pressedAt;
      pressedAt = null;
      if (at === null || cancelled || pointer.altKey) return;
      if (Math.hypot(pointer.clientX - at.x, pointer.clientY - at.y) > CLICK_SLOP) return;
      select(pointer);
    },
  };
}
