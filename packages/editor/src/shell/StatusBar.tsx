import { ENGINE_VERSION } from '@three-studio/core';
import { tooltip } from '@three-studio/ui';
import { useStore } from 'zustand';
import { selectSelection } from '../services/documents';
import { useServices } from '../servicesContext';
import { ToolbarGroup } from './ToolbarGroup';

/*
 * The window's foot: its start and its end are places (`status.start`,
 * `status.end`), filled by registration as the toolbars are.
 *
 * No word for Play or Pause here: the transport lights its button, and the
 * Viewport's play bar and badge say it where the game is.
 */
export function StatusBar() {
  return (
    <div className="flex h-6 shrink-0 items-center gap-3 bg-surface-0 px-3 text-2xs text-ink-dim">
      <ToolbarGroup place="status.start" />
      <div className="flex-1" />
      <ToolbarGroup place="status.end" />
    </div>
  );
}

/** How much is selected in the shown document. */
export function SelectionCount() {
  const selection = useStore(useServices().documents.store, selectSelection);
  return (
    <span>
      {selection.length === 0
        ? 'No selection'
        : selection.length === 1
          ? '1 object selected'
          : `${selection.length} objects selected`}
    </span>
  );
}

/** Named, because it is not the installer's number and may differ from it — see the note on `ENGINE_VERSION`. */
export function EngineVersion() {
  return <span {...tooltip('Engine version')}>v{ENGINE_VERSION}</span>;
}
