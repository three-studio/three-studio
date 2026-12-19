import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import {
  CommandButton,
  EDIT_MENU,
  HIERARCHY_ROW_MENU,
  INSPECTOR_PANEL,
  defineCommand,
  usePanel,
  useServices,
  type EditorRegistries,
  type EditorServices,
  type Panel,
} from '@three-studio/editor';
import { Flag, Radar } from 'lucide-react';
import { createElement, useSyncExternalStore } from 'react';

/*
 * The probe: a module's editor part as a module writes it — against the
 * editor's entry point alone, in a folder the kernel does not know — adding to
 * each point the editor opens to contribution. `test/probe.test.ts` checks each
 * one, and that no kernel file had to change for it.
 */

/**
 * What the probe keeps per window: how often its gestures ran there, the state
 * its flag toggles, and who follows that state — the window's services cannot
 * see it, so a view that shows it listens here.
 */
export interface ProbeState {
  pings: number;
  flagged: boolean;
  readonly listeners: Set<() => void>;
}

const states = new WeakMap<EditorServices, ProbeState>();

/** The probe's state in a window, made on first ask: a module's accessor, keyed by the window's services. */
export function probeOf(services: EditorServices): ProbeState {
  const known = states.get(services);
  if (known !== undefined) return known;
  const made = { pings: 0, flagged: false, listeners: new Set<() => void>() };
  states.set(services, made);
  return made;
}

/** A gesture of the probe's own, prefixed by its id, on a key no kernel command claims. */
export const ping = defineCommand({
  id: fixedId('command', 'probe.ping'),
  label: () => 'Probe: Ping',
  keys: ['F7'],
  can: () => true,
  run: (ctx) => {
    probeOf(ctx.services).pings += 1;
  },
});

/** A gesture that toggles a state of the probe's own, which it says through `checked`. */
export const flag = defineCommand({
  id: fixedId('command', 'probe.flag'),
  label: () => 'Probe: Flag',
  can: () => true,
  checked: (ctx) => probeOf(ctx.services).flagged,
  run: (ctx) => {
    const probe = probeOf(ctx.services);
    probe.flagged = !probe.flagged;
    for (const listener of probe.listeners) listener();
  },
});

/**
 * The flag's button, as a module shows a command that reads the module's own
 * state: a component of its own following that state, the command's button
 * inside it, rendered again with it.
 */
export function FlagButton() {
  const probe = probeOf(useServices());
  useSyncExternalStore(
    (onChange) => {
      probe.listeners.add(onChange);
      return () => probe.listeners.delete(onChange);
    },
    () => probe.flagged,
  );
  return createElement(CommandButton, { command: flag.id, icon: Flag });
}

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
  title: 'Probe',
  component: ProbePanelBody,
  place: { beside: [{ panel: INSPECTOR_PANEL, direction: 'within' }], otherwise: 'right' },
};

export function activate(registries: EditorRegistries): Disposable {
  return combineDisposables([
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
    // A command's button between the edit view's Grid and Animate, and a
    // component of its own after the Layout button.
    registries.toolbar.register({
      id: fixedId('toolbarItem', 'probe.ping'),
      place: 'edit.view',
      order: 25,
      show: { command: ping.id, icon: Radar, hint: 'Counts its presses' },
    }),
    registries.toolbar.register({ id: fixedId('toolbarItem', 'probe.flag'), place: 'main.end', order: 30, show: { component: FlagButton } }),
    registries.panels.register(probePanel),
    // On a Hierarchy row, when one entity is aimed at.
    registries.menuSections.register({
      id: fixedId('menuSection', 'probe.row'),
      menu: HIERARCHY_ROW_MENU,
      order: 80,
      when: (ctx) => ctx.selection.isSingle,
      entries: [flag.id],
    }),
  ]);
}
