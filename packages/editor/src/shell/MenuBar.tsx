import type { MenuId } from '@three-studio/core';
import { MenuTrigger } from '@three-studio/ui';
import { useState } from 'react';
import { currentContext } from '../commands/command';
import { useRegistries } from '../registriesContext';
import { useServices, useServicesWhile } from '../servicesContext';
import { buildMenu } from './menus';

/**
 * The editor's menus, on the left of the toolbar: the registered ones, by
 * order.
 *
 * Only the open menu is built, at render, from a context read then; while it is
 * open the bar follows every store of the window, since its rows ask commands
 * that may read any of them. Closed, the bar renders on its own state alone. It
 * used to hold eight subscriptions — the selection, unsaved work, saving, the
 * lock, the summary, the scenes, the scene, the start scene — each there only
 * so that a row built in render would not go stale, and each re-rendering the
 * bar with no menu open.
 *
 * Not a drag handle any more: only the title bar moves the window. A press
 * anywhere in this row reaches the page, which is what closes a menu left
 * open.
 */
export function MenuBar() {
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const registries = useRegistries();
  const services = useServices();
  useServicesWhile(openMenu !== null);

  const menus = [...registries.menuBar.values()].sort((a, b) => a.order - b.order);
  const close = () => setOpenMenu(null);

  return (
    <nav className="flex items-center gap-px text-2xs">
      {menus.map((menu) => (
        <MenuTrigger
          key={menu.id}
          open={openMenu === menu.id}
          onToggle={() => setOpenMenu((current) => (current === menu.id ? null : menu.id))}
          onHover={() => setOpenMenu((current) => (current === null ? null : menu.id))}
          onClose={close}
          items={openMenu === menu.id ? buildMenu(registries, menu.id, currentContext(registries, services)) : []}
          // The bar's small type. The lists used to hang inside the bar and
          // took it from there; floating, they would take the body's.
          menuClassName="text-2xs"
        >
          {menu.label}
        </MenuTrigger>
      ))}
    </nav>
  );
}
