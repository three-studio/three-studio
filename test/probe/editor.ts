import { combineDisposables, createEntity, fixedId, type AssetEntry, type AssetId, type Disposable, type EntityId } from '@three-studio/core';
import {
  EDIT_MENU,
  HIERARCHY_ROW_MENU,
  INSPECTOR_PANEL,
  defineCommand,
  defineWindowService,
  overlayToggle,
  placeTemplate,
  settingDrawer,
  usePanel,
  useServices,
  useStage,
  type EditorDialog,
  type EditorRegistries,
  type EditorServices,
  type AssetKindView,
  type HierarchyDecoration,
  type Panel,
  type RowButton,
  type ToolPointer,
  type ToolView,
  type ViewportTool,
  type WindowService,
  type WorldOverlay,
} from '@three-studio/editor';
import { callHost } from '@three-studio/host-api';
import { Flag, Lock, LockOpen, NotebookPen, Radar, ScanEye } from 'lucide-react';
import { createElement, useState } from 'react';
import { Group, Mesh, MeshBasicMaterial, RingGeometry } from 'three/webgpu';
import { createStore, useStore, type StoreApi } from 'zustand';
// Its own core part, as a module imports `@three-studio/<id>/core`.
import { PROBE_CATEGORY, probeCueKind, probeMarks, probeNoteKind } from './core';
import { pickShelf, writeNote } from './host-api';
import { CueSheet, textAt } from './runtime';

/*
 * The probe: a module's editor part as a module writes it — against the
 * editor's entry point alone, in a folder the kernel does not know — adding to
 * each point the editor opens to contribution. `test/probe.test.ts` checks each
 * one, and that no kernel file had to change for it.
 */

/** What the probe keeps per window. */
export interface ProbeState {
  /** How often its gesture ran there. */
  readonly pings: number;
  /** What its flag toggles: up, no game starts. */
  readonly flagged: boolean;
  /** How many points each of the brush's finished strokes had. */
  readonly strokes: readonly number[];
  /** The brush's one option: whether its strokes erase. */
  readonly erasing: boolean;
  /** The entities its lock button has locked: a state of the probe's own, which the row shows at rest. */
  readonly locked: ReadonlySet<EntityId>;
  /** The window is mounted, and what the probe would hear of it reaches it. */
  readonly listening: boolean;
}

/**
 * The probe's service, made once for each window and reached by its definition.
 * The kernel knows it by its store alone, which is what has a button, an open
 * menu and a Hierarchy row ask the probe's code again when its state moves —,
 * and by what it answers Play: every cue of the project, read as it stands. It
 * listens to the window from the moment that window is mounted, not from its
 * making, which a test does with no window at all.
 */
interface ProbeService extends WindowService {
  readonly store: StoreApi<ProbeState>;
}

export const probeService = defineWindowService<ProbeService>({
  id: fixedId('windowService', 'probe'),
  create({ assets }) {
    const store = createStore<ProbeState>(() => ({ pings: 0, flagged: false, strokes: [], erasing: false, locked: new Set(), listening: false }));
    return {
      store,
      start() {
        store.setState({ listening: true });
        return () => store.setState({ listening: false });
      },
      async beforePlay() {
        if (store.getState().flagged) return { ok: false, title: 'The probe is flagged', description: 'Take its flag off to play.' };
        const says = assets.byKind(probeCueKind.id).map(async ({ id }): Promise<[AssetId, string]> => {
          const url = assets.resolver.url(id);
          return [id, url === null ? '' : (await textAt(url)).trim()];
        });
        return { ok: true, kind: probeCueKind.id, bundle: new CueSheet(new Map(await Promise.all(says))) };
      },
    };
  },
});

/** A gesture of the probe's own, prefixed by its id, on a key no kernel command claims. */
export const ping = defineCommand({
  id: fixedId('command', 'probe.ping'),
  label: () => 'Probe: Ping',
  keys: ['F7'],
  can: () => true,
  run: ({ services }) => probeService.of(services).store.setState(({ pings }) => ({ pings: pings + 1 })),
});

/** A gesture that toggles a state of the probe's own, which it says through `checked`. */
export const flag = defineCommand({
  id: fixedId('command', 'probe.flag'),
  label: () => 'Probe: Flag',
  can: () => true,
  checked: ({ services }) => probeService.of(services).store.getState().flagged,
  run: ({ services }) => probeService.of(services).store.setState(({ flagged }) => ({ flagged: !flagged })),
});

/** The probe's own menu in the bar. */
export const PROBE_MENU = fixedId('menu', 'probe');

/** What the probe's panel shows: whether its tab is on screen, read as a module's panel reads it. */
function ProbePanelBody() {
  const { visible } = usePanel();
  return createElement('p', null, visible ? 'Probe on screen' : 'Probe hidden');
}

/** A panel of the probe's own, opened from the Window menu: as a tab of the Inspector, else along the right edge. */
export const probePanel: Panel = {
  id: fixedId('panel', 'probe.panel'),
  label: 'Probe',
  component: ProbePanelBody,
  place: { beside: [{ panel: INSPECTOR_PANEL, direction: 'within' }], otherwise: 'right' },
};

/** The brush's icon: an SVG of the probe's own, no icon library behind it. */
function BrushIcon({ size = 16, className }: { readonly size?: number; readonly className?: string }) {
  return createElement(
    'svg',
    { width: size, height: size, className, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor' },
    createElement('circle', { cx: 8, cy: 8, r: 5 }),
  );
}

/** The brush's options in the edit toolbar while it is the tool: a toggle of its erase mode. */
export function BrushOptions() {
  const { store } = probeService.of(useServices());
  const erasing = useStore(store, (s) => s.erasing);
  return createElement('button', { 'aria-pressed': erasing, onClick: () => store.setState({ erasing: !erasing }) }, 'Erase');
}

/**
 * A painting tool as a module writes one: a ring on the surface under the
 * pointer, drawn in the view's own group; a stroke from the press to the
 * release, a point per move; nothing left behind once it is left.
 */
export const brush: ViewportTool = {
  id: fixedId('viewportTool', 'probe.brush'),
  label: 'Probe Brush',
  icon: BrushIcon,
  // Beside the kernel's Q, W, E and R, by position.
  key: 'KeyT',
  options: BrushOptions,
  activate: (view: ToolView) => {
    const ring = new Mesh(new RingGeometry(0.4, 0.5, 32), new MeshBasicMaterial());
    ring.visible = false;
    view.drawing.add(ring);
    let points: number | null = null;
    const follow = (pointer: ToolPointer) => {
      const hit = view.hit(pointer);
      ring.visible = hit !== null;
      if (hit !== null) ring.position.copy(hit.point);
    };
    return {
      press: (pointer) => {
        points = 1;
        follow(pointer);
      },
      move: (pointer) => {
        follow(pointer);
        if (points !== null) points += 1;
      },
      release: (_pointer, cancelled) => {
        if (points !== null && !cancelled) {
          const { store } = probeService.of(view.services);
          store.setState({ strokes: [...store.getState().strokes, points] });
        }
        points = null;
      },
      dispose: () => {
        view.drawing.remove(ring);
        ring.geometry.dispose();
        ring.material.dispose();
      },
    };
  },
};

/**
 * An overlay over the running game as a module writes one: a drawing of its
 * own, laid over the game's image while its toggle has it shown.
 */
export const probeOverlay: WorldOverlay = {
  id: fixedId('worldOverlay', 'probe.overlay'),
  create: () => {
    const root = new Group();
    root.name = 'Probe overlay';
    return { root, update: () => true, dispose: () => root.clear() };
  },
};

/** Its toggle, made from it: one call, its state the window's shown overlays. */
export const toggleProbeOverlay = overlayToggle(probeOverlay, {
  id: fixedId('command', 'probe.toggleOverlay'),
  label: 'Probe Overlay',
});

/** A word of the probe's in the status bar, before the engine's version. */
export function ProbeStatus() {
  const pings = useStore(probeService.of(useServices()).store, (s) => s.pings);
  return createElement('span', null, `Probe: ${pings} pings`);
}

/** A note over the stage, under the capture hint, while the game runs: an item reads the stage to decide. */
export function ProbeStage() {
  if (useStage().view.mode === 'edit') return null;
  return createElement('span', null, 'Probe over the game');
}

/** A mark of the probe's own on a Hierarchy row: a problem on any entity named "Probe". */
export const probeDecoration: HierarchyDecoration = {
  id: fixedId('hierarchyDecoration', 'probe.decoration'),
  decorate: (row) => (row.entity.name === 'Probe' ? { problems: ['Probed'] } : null),
};

/** Locks or unlocks the entities it is run on, in the probe's own state. */
export const lockRow = defineCommand({
  id: fixedId('command', 'probe.lock'),
  label: () => 'Probe: Lock',
  can: () => true,
  run: (ctx) => {
    const { store } = probeService.of(ctx.services);
    const locked = new Set(store.getState().locked);
    for (const id of ctx.selection.ids) {
      if (!locked.delete(id)) locked.add(id);
    }
    store.setState({ locked });
  },
});

const lockedIn = (services: EditorServices) => probeService.of(services).store.getState().locked;

/**
 * A row button over the probe's own command, as a module adds a lock: shown
 * under the pointer, and kept in sight, shut, while the row's entity is locked
 * in the window's own probe state.
 */
export const lockButton: RowButton = {
  id: fixedId('rowButton', 'probe.lock'),
  command: lockRow.id,
  targets: 'row',
  icon: LockOpen,
  label: (row, { services }) => (lockedIn(services).has(row.entity.id) ? 'Unlock' : 'Lock'),
  shows: { when: (row, { services }) => lockedIn(services).has(row.entity.id), icon: Lock },
};

/** Asks the probe's backend part, in the main process, for a note: every window lists it, told by the project. */
export const writeHello = defineCommand({
  id: fixedId('command', 'probe.writeHello'),
  label: () => 'Probe: Write Hello',
  can: () => true,
  run: async ({ services }) => {
    try {
      await callHost(services.host, writeNote, 'Hello', 'Hello from the probe', services.assets.store.getState().folder);
    } catch (cause) {
      services.console.append('error', `Probe: ${String(cause)}`);
    }
  },
});

/** The probe's dialog: the shelf picked, and the button that has one picked. */
function Shelf({ onClose }: { readonly onClose: () => void }) {
  const { host } = useServices();
  const [shelf, setShelf] = useState<string | null>(null);
  return createElement(
    'section',
    null,
    createElement('p', null, shelf ?? 'No shelf yet'),
    createElement('button', { onClick: () => void callHost(host, pickShelf).then(setShelf) }, 'Choose…'),
    createElement('button', { onClick: onClose }, 'Done'),
  );
}

export const shelfDialog: EditorDialog = { id: 'probe.shelf', component: Shelf };

/** Opens it: a dialog is in no registry, the command hands it over whole. */
export const openShelf = defineCommand({
  id: fixedId('command', 'probe.openShelf'),
  label: () => 'Probe: Shelf…',
  can: () => true,
  run: ({ services }) => services.ui.openDialog(shelfDialog),
});

/** The probe's drawer for its list: it throws on purpose, so the view must contain it. */
function MarksDrawer(): never {
  throw new Error('the probe fails on purpose');
}

/** An icon of the probe's own, an SVG as a module draws one: no library's. */
export function NoteIcon({ size = 16, strokeWidth = 1.5, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return createElement(
    'svg',
    { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth, className },
    createElement('path', { d: 'M3 2h7l3 3v9H3z' }),
  );
}

/** How a probe note shows: its icon, its level under its name, an empty entity named after it on a drop. */
export const probeNoteView: AssetKindView = {
  id: probeNoteKind.id,
  icon: NoteIcon,
  detail: (asset: AssetEntry) => (asset.settings.kind === 'probe.note' ? `Level ${asset.settings.level}` : null),
  place: (asset, at, ctx) => {
    placeTemplate(ctx, asset, createEntity(asset.name), at);
  },
};

export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
    registries.windowServices.register(probeService),
    registries.commands.register(ping),
    registries.commands.register(flag),
    // After Window, the kernel's last.
    registries.menuBar.register({ id: PROBE_MENU, label: 'Probe', order: 60 }),
    registries.menuSections.register({
      id: fixedId('menuSection', 'probe.menu'),
      menu: PROBE_MENU,
      order: 10,
      entries: [ping.id, flag.id],
    }),
    // Between the kernel's history (20) and selection (30) sections of Edit.
    registries.menuSections.register({
      id: fixedId('menuSection', 'probe.edit'),
      menu: EDIT_MENU,
      order: 25,
      entries: [ping.id],
    }),
    // A command's button between the edit view's Grid and Animate, and one that
    // says its state after the Layout button.
    registries.toolbar.register({
      id: fixedId('toolbarItem', 'probe.ping'),
      place: 'edit.view',
      order: 25,
      show: { command: ping.id, icon: Radar, hint: 'Counts its presses' },
    }),
    registries.toolbar.register({ id: fixedId('toolbarItem', 'probe.flag'), place: 'main.end', order: 30, show: { command: flag.id, icon: Flag } }),
    registries.panels.register(probePanel),
    registries.tools.register(brush),
    registries.toolbar.register({ id: fixedId('toolbarItem', 'probe.status'), place: 'status.end', order: 5, show: { component: ProbeStatus } }),
    registries.toolbar.register({ id: fixedId('toolbarItem', 'probe.stage'), place: 'stage.bottom', order: 20, show: { component: ProbeStage } }),
    registries.worldOverlays.register(probeOverlay),
    registries.commands.register(toggleProbeOverlay),
    // On the play bar's right, after the kernel's Stats.
    registries.toolbar.register({
      id: fixedId('toolbarItem', 'probe.overlay'),
      place: 'play.view',
      order: 30,
      show: { command: toggleProbeOverlay.id, icon: ScanEye },
    }),
    // On every Hierarchy row: a mark after the kernel's, a lock after the trash.
    registries.hierarchyDecorations.register(probeDecoration),
    registries.commands.register(lockRow),
    registries.rowButtons.register(lockButton),
    registries.commands.register(writeHello),
    registries.commands.register(openShelf),
    // In the Project panel's bar, after what the kernel makes in the open folder.
    registries.toolbar.register({
      id: fixedId('toolbarItem', 'probe.writeHello'),
      place: 'project.create',
      order: 40,
      show: { command: writeHello.id, icon: NotebookPen },
    }),
    // On a Hierarchy row, when one entity is aimed at.
    registries.menuSections.register({
      id: fixedId('menuSection', 'probe.row'),
      menu: HIERARCHY_ROW_MENU,
      order: 80,
      when: (ctx) => ctx.selection.isSingle,
      entries: [flag.id],
    }),
    // A page of its own, after the kernel's Rendering.
    registries.settingsCategories.register({
      id: PROBE_CATEGORY,
      label: 'Probe',
      scope: 'project',
      order: 90,
      drawers: [settingDrawer(probeMarks, MarksDrawer)],
    }),
    registries.assetKindViews.register(probeNoteView),
  ]);
}
