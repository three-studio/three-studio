import { useToastStore } from '../state/toastStore';
import { Toasts } from '@three-studio/ui';

/** The editor's toasts, as `toastStore` holds them, drawn by the kit. */
export function ToastHost() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const clear = useToastStore((s) => s.clear);
  return <Toasts toasts={toasts} onDismiss={dismiss} onClear={clear} />;
}
