import { Box, Globe, ListTree, type LucideIcon, Magnet, Move3d } from 'lucide-react';
import { useStore } from 'zustand';
import { toggleSnap } from '../commands/viewCommands';
import { CommandButton } from '../shell/CommandButton';
import { Contained } from '../shell/Contained';
import { TRANSFORM_SPACES, type PivotMode, type TransformSpace } from '../services/viewportState';
import { SPACE_KEY } from '../shell/useShortcuts';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { ToolbarGroup } from '../shell/ToolbarGroup';
import { ToolbarSeparator, ToolButton, ToolSplitToggle, ToolToggle } from '@three-studio/ui';
import { ViewHeader } from './PanelShell';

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
  const { viewport } = useServices();
  const { tools } = useRegistries();
  const active = useStore(viewport.store, (s) => s.tool);
  const Options = tools.get(active)?.options;

  return (
    <ViewHeader>
      <ToolbarGroup place="edit.tools" />

      {/* The active tool's own settings, as Unity's Tool Settings: Select has none. */}
      {Options !== undefined && (
        <>
          <ToolbarSeparator />
          <Contained key={active} contribution={{ kind: 'tool options', id: active }}>
            <Options />
          </Contained>
        </>
      )}

      <div className="ml-auto flex items-center gap-0.5">
        <ToolbarGroup place="edit.view" />
      </div>
    </ViewHeader>
  );
}

/**
 * The registered tools, one button each in registration order — its key as the
 * keyboard in use engraves it, A for Select on AZERTY where the key sits — lit
 * for the active one.
 */
export function ToolGroup() {
  const { shortcuts, viewport } = useServices();
  const { tools } = useRegistries();
  const active = useStore(viewport.store, (s) => s.tool);
  return (
    <>
      {tools.values().map((tool) => (
        <ToolButton
          key={tool.id}
          icon={tool.icon}
          label={tool.label}
          shortcut={tool.key === undefined ? undefined : shortcuts.positionalKeyLabel(tool.key)}
          active={active === tool.id}
          onClick={() => viewport.setTool(tool.id)}
        />
      ))}
    </>
  );
}

/**
 * What the handles do: the options of Move, Rotate and Scale. Not shown under
 * Select, which has no handles for them to change.
 */
export function TransformOptions() {
  return (
    <>
      <PivotToggle />
      <SpaceToggle />
      <CommandButton command={toggleSnap.id} icon={Magnet} />
    </>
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
  const gizmo = useStore(viewport.store, (s) => s.gizmo);
  const transformSpace = useStore(viewport.store, (s) => s.transformSpace);

  // Scale is oriented to the object whatever the button says, so in that mode
  // the button says the truth rather than the store's value.
  const scaleForcesLocal = gizmo === 'scale';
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
