import { combineDisposables, fixedId, type Disposable } from '@three-studio/core';
import {
  EDIT_MENU,
  HIERARCHY_ROW_MENU,
  defineCommand,
  type EditorRegistries,
  type EditorServices,
} from '@three-studio/editor';

/*
 * The probe: a module's editor part as a module writes it — against the
 * editor's entry point alone, in a folder the kernel does not know — adding to
 * each point the editor opens to contribution. `test/probe.test.ts` checks each
 * one, and that no kernel file had to change for it.
 */

/** What the probe keeps per window: how often its gestures ran there, and the state its flag toggles. */
export interface ProbeState {
  pings: number;
  flagged: boolean;
}

const states = new WeakMap<EditorServices, ProbeState>();

/** The probe's state in a window, made on first ask: a module's accessor, keyed by the window's services. */
export function probeOf(services: EditorServices): ProbeState {
  const known = states.get(services);
  if (known !== undefined) return known;
  const made = { pings: 0, flagged: false };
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
  },
});

/** The probe's own menu in the bar. */
export const PROBE_MENU = fixedId('menu', 'probe');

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
