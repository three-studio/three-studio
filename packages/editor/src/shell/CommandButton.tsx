import type { CommandId } from '@three-studio/core';
import { ToolButton } from '@three-studio/ui';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useSyncExternalStore } from 'react';
import { currentContext } from '../commands/command';
import { useRegistries } from '../registriesContext';
import { watchServices } from '../services/services';
import { useServices } from '../servicesContext';
import { STOP_TO_EDIT } from '../state/sceneLock';
import { commandSnapshot } from './toolbars';

interface CommandButtonProps {
  command: CommandId;
  icon: LucideIcon;
  /** What the button does, beside its label in the tooltip. */
  hint?: string | undefined;
  /** For a bar whose presses must leave the keyboard where it was: the game's. */
  takesNoFocus?: boolean;
  /** Lit whatever the command's state, for a slot whose state is its bar's: Stop, where Play was. */
  active?: boolean;
  activeClassName?: string;
}

/**
 * A command as a toolbar button: its label and key in the tooltip, greyed when
 * it cannot act — saying Stop to edit while it only waits for Stop — and lit
 * while it is on. Nothing drawn for a command the registry lacks.
 *
 * It follows every store of the window, and renders again only when one of its
 * answers changes (`commandSnapshot`). A module command reading state of the
 * module's own is not followed: the module shows it in a component of its own
 * that follows that state, with this button inside it.
 */
export function CommandButton({ command: id, icon, hint, takesNoFocus = false, active, activeClassName }: CommandButtonProps) {
  const registries = useRegistries();
  const services = useServices();
  const command = registries.commands.get(id);
  const subscribe = useCallback((onChange: () => void) => watchServices(services, onChange), [services]);
  useSyncExternalStore(subscribe, () =>
    command === undefined ? '' : commandSnapshot(command, currentContext(registries, services)),
  );
  if (command === undefined) return null;

  const context = currentContext(registries, services);
  const waits = command.waitsForStop(context);
  return (
    <ToolButton
      icon={icon}
      label={command.label(context)}
      shortcut={services.shortcuts.hint(id)}
      hint={waits ? STOP_TO_EDIT : hint}
      active={active ?? command.checked?.(context) ?? false}
      {...(activeClassName === undefined ? {} : { activeClassName })}
      disabled={!command.can(context)}
      takesNoFocus={takesNoFocus}
      // A click reads its own context, as a gesture is read at the moment it is made.
      onClick={() => command.run(currentContext(registries, services))}
    />
  );
}
