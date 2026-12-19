import { MenuTrigger } from '@three-studio/ui';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { currentContext } from '../commands/command';
import { useRegistries } from '../registriesContext';
import { useServices, useServicesWhile } from '../servicesContext';
import { LAYOUTS_MENU, buildMenu } from './menus';

/** Layout ▾: Window ▸ Layouts ▸, the same menu, at the end of the main toolbar. */
export function LayoutButton() {
  const [open, setOpen] = useState(false);
  // The open menu follows the window's stores, the saved layouts among them: a
  // delete keeps it open, and its row goes at once.
  useServicesWhile(open);
  const registries = useRegistries();
  const services = useServices();

  return (
    <MenuTrigger
      open={open}
      onToggle={() => setOpen((current) => !current)}
      onHover={() => undefined}
      onClose={() => setOpen(false)}
      align="right"
      className="flex h-7 items-center gap-1 rounded-sm px-2 text-2xs hover:bg-surface-3"
      items={open ? buildMenu(registries, LAYOUTS_MENU, currentContext(registries, services)) : []}
    >
      <span className="flex items-center gap-1">
        Layout
        <ChevronDown size={12} strokeWidth={2} />
      </span>
    </MenuTrigger>
  );
}
