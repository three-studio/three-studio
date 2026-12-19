import type { IDockviewPanelProps } from 'dockview-react';
import { Puzzle } from 'lucide-react';
import { PanelPlaceholder } from '../panels/PanelShell';

/**
 * The tab of a panel a stored layout names and no part of this window
 * registers: its title kept, saying why it is empty. The kernel's own, so it
 * may read the dock's props: its title is the only thing it has of the panel.
 */
export function MissingPanel({ api }: IDockviewPanelProps) {
  return <PanelPlaceholder icon={Puzzle} title={api.title ?? api.id} milestone="The module that adds this panel is not loaded." />;
}
