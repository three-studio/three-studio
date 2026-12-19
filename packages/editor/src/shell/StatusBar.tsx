import { ENGINE_VERSION } from '@three-studio/core';
import { useStore } from 'zustand';
import { selectSelection } from '../services/documents';
import { useServices } from '../servicesContext';
import { tooltip } from '@three-studio/ui';

export function StatusBar() {
  const selection = useStore(useServices().documents.store, selectSelection);

  return (
    <div className="flex h-6 shrink-0 items-center gap-3 bg-surface-0 px-3 text-2xs text-ink-dim">
      <span>
        {selection.length === 0
          ? 'No selection'
          : selection.length === 1
            ? '1 object selected'
            : `${selection.length} objects selected`}
      </span>
      <div className="flex-1" />
      {/* No word for Play or Pause here: the transport lights its button, and
          the Viewport's play bar and badge say it where the game is. */}
      {/* Named, because it is not the installer's number and may differ from
          it — see the note on `ENGINE_VERSION`. */}
      <span {...tooltip('Engine version')}>v{ENGINE_VERSION}</span>
    </div>
  );
}
