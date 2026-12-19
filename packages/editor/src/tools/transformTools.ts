import { fixedId } from '@three-studio/core';
import { Move, MousePointer2, RotateCw, Scale3d } from 'lucide-react';
import { TransformOptions } from '../panels/EditToolbar';
import type { GizmoMode } from '../viewport/toolSurface';
import { selectOnClick, type ToolView, type ViewportTool } from './tool';

/*
 * The kernel's four tools, on Unity's Q/W/E/R. Their ids keep the gizmo's mode
 * names, which is what a window starts on (`translate`).
 */

export const SELECT_TOOL = fixedId('viewportTool', 'select');
export const MOVE_TOOL = fixedId('viewportTool', 'translate');
export const ROTATE_TOOL = fixedId('viewportTool', 'rotate');
export const SCALE_TOOL = fixedId('viewportTool', 'scale');

/** A tool that shows the gizmo in `mode` while it is active, and selects on a click. */
function handles(mode: GizmoMode) {
  return (view: ToolView) => {
    view.setGizmo(mode);
    return selectOnClick(view);
  };
}

export const TRANSFORM_TOOLS: readonly ViewportTool[] = [
  { id: SELECT_TOOL, label: 'Select', icon: MousePointer2, key: 'KeyQ', activate: selectOnClick },
  { id: MOVE_TOOL, label: 'Move', icon: Move, key: 'KeyW', options: TransformOptions, activate: handles('translate') },
  { id: ROTATE_TOOL, label: 'Rotate', icon: RotateCw, key: 'KeyE', options: TransformOptions, activate: handles('rotate') },
  { id: SCALE_TOOL, label: 'Scale', icon: Scale3d, key: 'KeyR', options: TransformOptions, activate: handles('scale') },
];
