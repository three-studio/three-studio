import type { ToolbarPlace } from '../registries';
import { useRegistries } from '../registriesContext';
import { CommandButton } from './CommandButton';
import { Contained } from './Contained';
import { toolbarItems } from './toolbars';

/**
 * The items of one place, side by side, inside whatever box its bar draws. A
 * command's button takes no focus, so that a press leaves the keyboard with the
 * game, but in the edit view's header and the Project panel's bar.
 *
 * A control of an item's own is contained: one that throws leaves its place
 * empty and the bar drawn. A command's button needs none, its answers being
 * contained by the command itself (`defineCommand`).
 */
export function ToolbarGroup({ place }: { place: ToolbarPlace }) {
  const registries = useRegistries();
  const takesNoFocus = !/^(edit|project)\./.test(place);
  return (
    <>
      {toolbarItems(registries, place).map(({ id, show }) =>
        'command' in show ? (
          <CommandButton key={id} command={show.command} icon={show.icon} hint={show.hint} takesNoFocus={takesNoFocus} />
        ) : (
          <Contained key={id} contribution={{ kind: 'toolbar item', id }}>
            <show.component />
          </Contained>
        ),
      )}
    </>
  );
}
