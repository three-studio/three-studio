import { fixedId, type Disposable } from '@three-studio/core';
import { defineCommand, type EditorRegistries, type EditorServices } from '@three-studio/editor';

/*
 * The probe: a module's editor part as a module writes it — against the
 * editor's entry point alone, in a folder the kernel does not know — adding to
 * each point the editor opens to contribution. `test/probe.test.ts` checks each
 * one, and that no kernel file had to change for it.
 */

/** What the probe keeps per window: how often its gestures ran there. */
export interface ProbeState {
  pings: number;
}

const states = new WeakMap<EditorServices, ProbeState>();

/** The probe's state in a window, made on first ask: a module's accessor, keyed by the window's services. */
export function probeOf(services: EditorServices): ProbeState {
  const known = states.get(services);
  if (known !== undefined) return known;
  const made = { pings: 0 };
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

export function activate(registries: EditorRegistries): Disposable {
  return registries.commands.register(ping);
}
