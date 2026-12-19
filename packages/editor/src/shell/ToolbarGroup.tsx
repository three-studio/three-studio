import type { ToolbarPlace } from '../registries';
import { useRegistries } from '../registriesContext';
import { CommandButton } from './CommandButton';
import { toolbarItems } from './toolbars';

/**
 * The items of one place, side by side, inside whatever box its bar draws. The
 * main toolbar's and the play bar's command buttons take no focus: a press on
 * them leaves the keyboard with the game.
 */
export function ToolbarGroup({ place }: { place: ToolbarPlace }) {
  const registries = useRegistries();
  const takesNoFocus = !place.startsWith('edit.');
  return (
    <>
      {toolbarItems(registries, place).map(({ id, show }) =>
        'command' in show ? (
          <CommandButton key={id} command={show.command} icon={show.icon} hint={show.hint} takesNoFocus={takesNoFocus} />
        ) : (
          <show.component key={id} />
        ),
      )}
    </>
  );
}
