import {
  Box,
  Globe,
  ListTree,
  type LucideIcon,
  Move3d,
  MousePointer2,
  Move,
  RotateCw,
  Scale3d,
} from 'lucide-react';
import { useStore } from 'zustand';
import {
  TRANSFORM_SPACES,
  type PivotMode,
  type TransformMode,
  type TransformSpace,
} from '../services/viewportState';
import { SPACE_KEY, TOOL_KEYS } from '../shell/useShortcuts';
import type { ShortcutsService } from '../services/shortcuts';
import { useServices } from '../servicesContext';
import { ToolbarGroup } from '../shell/ToolbarGroup';
import { ToolbarSeparator, ToolButton, ToolSplitToggle, ToolToggle } from '@three-studio/ui';
import { ViewHeader } from './PanelShell';

interface TransformTool {
  mode: TransformMode;
  icon: LucideIcon;
  label: string;
}

const TRANSFORM_TOOLS: readonly TransformTool[] = [
  { mode: 'select', icon: MousePointer2, label: 'Select' },
  { mode: 'translate', icon: Move, label: 'Move' },
  { mode: 'rotate', icon: RotateCw, label: 'Rotate' },
  { mode: 'scale', icon: Scale3d, label: 'Scale' },
];

/**
 * The key that picks a tool, as the keyboard in use engraves it: read from the
 * table the key handler listens with, so the two cannot drift, and named by
 * the shortcuts service's `positionalKeyLabel` — A for Select on AZERTY, where the key sits.
 */
function toolKey(shortcuts: ShortcutsService, mode: TransformMode): string | undefined {
  const code = Object.keys(TOOL_KEYS).find((key) => TOOL_KEYS[key] === mode);
  return code === undefined ? undefined : shortcuts.positionalKeyLabel(code);
}

/**
 * What each handle space is called, drawn as, and does.
 *
 * "Auto" is the author's word for `parent`, and `parent` is what it computes:
 * the parent's axes, which are the world's at the root because a root entity's
 * parent carries no transform. Blender ships the same orientation and calls it
 * Parent; the hint is here so the button does not have to be believed on
 * faith.
 */
const SPACE_LABELS: Record<TransformSpace, string> = {
  world: 'Global',
  local: 'Local',
  parent: 'Auto',
};

const SPACE_ICONS: Record<TransformSpace, LucideIcon> = {
  world: Globe,
  local: Move3d,
  parent: ListTree,
};

const SPACE_HINTS: Record<TransformSpace, string> = {
  world: 'Handles on the world axes',
  local: "Handles on the object's own axes",
  parent: "Handles on the parent's axes, the world's at the root",
};

/**
 * Why the space button is greyed out in Scale, said where the question comes
 * up: on the button itself. The comment on the button, in the markup below,
 * gives the reason at length.
 */
const SCALE_SPACE_HINT = "Scale always works along the object's own axes";

/**
 * What Pivot and Center do, for the same reason as `SPACE_HINTS`: the word on
 * the button names the mode, and the tooltip says what the handles will do.
 */
const PIVOT_HINTS: Record<PivotMode, string> = {
  pivot: "Handles on the active object's origin",
  center: "Handles on the centre of the selection's bounds",
};

/**
 * The edit view's own header: the tools, then what the handles do, on the
 * left; what the view shows on the right. From the press of Play to Stop the
 * play bar takes its place, in the same strip.
 *
 * In the panel rather than in the window's toolbar, because every control here
 * is about this view and no other — Blender heads each 3D view the same way. A
 * strip of the panel's own rather than buttons laid over the canvas: the canvas
 * starts below it, so no part of the scene is ever under a button.
 */
export function EditToolbar() {
  const { shortcuts, viewport } = useServices();
  const transformMode = useStore(viewport.store, (s) => s.transformMode);

  return (
    <ViewHeader>
      {TRANSFORM_TOOLS.map((tool) => (
        <ToolButton
          key={tool.mode}
          icon={tool.icon}
          label={tool.label}
          shortcut={toolKey(shortcuts, tool.mode)}
          active={transformMode === tool.mode}
          onClick={() => viewport.setTransformMode(tool.mode)}
        />
      ))}

      <ToolbarSeparator />
      <ToolbarGroup place="edit.handles" />

      <div className="ml-auto flex items-center gap-0.5">
        <ToolbarGroup place="edit.view" />
      </div>
    </ViewHeader>
  );
}

/** Pivot or Center: a word that names the mode, so a control of its own rather than a command's icon. */
export function PivotToggle() {
  const { viewport } = useServices();
  const pivotMode = useStore(viewport.store, (s) => s.pivotMode);
  return (
    <ToolToggle
      label={pivotMode === 'center' ? 'Center' : 'Pivot'}
      hint={PIVOT_HINTS[pivotMode]}
      icon={Box}
      active={pivotMode === 'center'}
      onClick={viewport.togglePivotMode}
    />
  );
}

/**
 * The handle space: a split button, its face cycling the spaces — the key that
 * does the same sits by position — and its menu picking one.
 */
export function SpaceToggle() {
  const { shortcuts, viewport } = useServices();
  const transformMode = useStore(viewport.store, (s) => s.transformMode);
  const transformSpace = useStore(viewport.store, (s) => s.transformSpace);

  // Scale is oriented to the object whatever the button says, so in that mode
  // the button says the truth rather than the store's value.
  const scaleForcesLocal = transformMode === 'scale';
  const shownSpace: TransformSpace = scaleForcesLocal ? 'local' : transformSpace;

  return (
    /*
      Scale has no Global, so the button stops offering one. Three forces
      local space for scale internally, because a non-uniform scale along a
      world axis on a rotated object is a shear and position/rotation/scale
      has nowhere to put shear — `GizmoController` argues it at length and
      `pivotPose` is where it is enforced. A button announcing "Global"
      while the gizmo does the opposite is the interface lying; Unity and
      Unreal grey theirs out for the same reason.
    */
    <ToolSplitToggle
      label={SPACE_LABELS[shownSpace]}
      hint={scaleForcesLocal ? SCALE_SPACE_HINT : SPACE_HINTS[shownSpace]}
      icon={SPACE_ICONS[shownSpace]}
      shortcut={shortcuts.positionalKeyLabel(SPACE_KEY)}
      active={shownSpace !== 'world'}
      disabled={scaleForcesLocal}
      onCycle={viewport.cycleTransformSpace}
      items={TRANSFORM_SPACES.map((space) => ({
        label: SPACE_LABELS[space],
        icon: SPACE_ICONS[space],
        checked: space === shownSpace,
        onSelect: () => viewport.setTransformSpace(space),
      }))}
    />
  );
}
