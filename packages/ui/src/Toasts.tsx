import { useEffect, useRef, useState } from 'react';
import { Alert, type AlertProps } from './Alert';
import { Floating } from './Floating';

export type ToastInput = Omit<AlertProps, 'onDismiss'> & {
  /**
   * Milliseconds before it disappears. Defaults to 5s for `info` and
   * `success`, and to never for anything else.
   */
  duration?: number | null;
};

export interface Toast extends ToastInput {
  id: string;
  createdAt: number;
}

const DEFAULT_DURATION_MS = 5000;

/**
 * How long a toast stays: information and success dismiss themselves; warnings
 * and errors do not — something went wrong is not a message to time out from
 * under someone. Presentation, so the kit's, beside the timer that applies it.
 */
export function defaultDuration(toast: ToastInput): number | null {
  if (toast.duration !== undefined) return toast.duration;
  // A task in flight has no business expiring, and a failure has to be read.
  if (toast.kind === 'progress' || toast.kind === 'error' || toast.kind === 'warning') return null;
  return DEFAULT_DURATION_MS;
}

/**
 * Where transient messages appear: bottom right, newest at the bottom. Drawn by
 * `Floating`, like everything that floats above the window. What they say and
 * when they go are the caller's: it hands the toasts in and hears each dismissal.
 */
export function Toasts({
  toasts,
  onDismiss,
  onClear,
}: {
  toasts: readonly Toast[];
  onDismiss: (id: string) => void;
  onClear: () => void;
}) {
  const [paused, setPaused] = useState(false);

  if (toasts.length === 0) return null;

  return (
    <Floating
      layer="toast"
      // Hovering the stack stops the clock: reading a message should not be a
      // race against it, and reaching for its action even less so.
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      className="pointer-events-none bottom-3 right-3 flex flex-col items-end gap-2"
    >
      {toasts.length > 1 && (
        <button
          type="button"
          onClick={onClear}
          className="pointer-events-auto rounded-xs bg-surface-2/90 px-2 py-1 text-2xs text-ink-dim shadow-lg shadow-black/40 hover:text-ink"
        >
          Clear all
        </button>
      )}

      {toasts.map((toast) => (
        <div key={toast.id} className="pointer-events-auto">
          <TimedToast toast={toast} paused={paused} onDismiss={() => onDismiss(toast.id)} />
        </div>
      ))}
    </Floating>
  );
}

function TimedToast({
  toast,
  paused,
  onDismiss,
}: {
  toast: Toast;
  paused: boolean;
  onDismiss: () => void;
}) {
  const duration = defaultDuration(toast);
  // Read through a ref so the timer is not restarted every time the pointer
  // moves; only a real change of toast or of pause state should reset it.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (duration === null || paused) return;
    const remaining = Math.max(0, duration - (Date.now() - toast.createdAt));
    const timer = setTimeout(() => dismissRef.current(), remaining);
    return () => clearTimeout(timer);
  }, [duration, paused, toast.createdAt]);

  return <Alert {...toast} onDismiss={onDismiss} />;
}
