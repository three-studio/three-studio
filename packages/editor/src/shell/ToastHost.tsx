import { Toasts } from '@three-studio/ui';
import { useStore } from 'zustand';
import { useServices } from '../servicesContext';

/** The window's toasts, as its notifications service holds them, drawn by the kit. */
export function ToastHost() {
  const { notifications } = useServices();
  const toasts = useStore(notifications.store, (s) => s.toasts);
  return <Toasts toasts={toasts} onDismiss={notifications.dismiss} onClear={notifications.clear} />;
}
