import type { ReactNode } from 'react';
import { useStore } from 'zustand';
import type { EditorDialog } from '../services/ui';
import { useServices } from '../servicesContext';
import { Contained } from './Contained';

/** The dialog a command opened, if one is: whatever it handed over, drawn here. */
export function DialogHost() {
  const { ui } = useServices();
  return shownDialog(
    useStore(ui.store, (s) => s.dialog),
    ui.closeDialog,
  );
}

/**
 * A dialog, contained. One that throws is closed as well as said: left open it
 * would draw nothing, and the command that opens it would seem dead. Closed, it
 * is unmounted with its failure, so opening it again starts afresh.
 */
export function shownDialog(dialog: EditorDialog | null, onClose: () => void): ReactNode {
  if (dialog === null) return null;
  const { id, component: Dialog } = dialog;
  return (
    <Contained contribution={{ kind: 'dialog', id }} onFault={onClose}>
      <Dialog onClose={onClose} />
    </Contained>
  );
}
