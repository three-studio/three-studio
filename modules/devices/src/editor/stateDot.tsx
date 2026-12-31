import type { DeviceDot } from './buttonView';

/* The server's state, as the button and its popover both show it. */

const DOT_CLASSES: Readonly<Record<DeviceDot, string>> = {
  none: 'bg-ink-dim',
  starting: 'animate-pulse bg-accent',
  running: 'bg-ok',
  slid: 'bg-warn',
  error: 'bg-error',
};

/** The same tones, for a number standing where the dot would. */
const COUNT_CLASSES: Readonly<Record<DeviceDot, string>> = {
  none: 'text-ink-dim',
  starting: 'animate-pulse text-accent',
  running: 'text-ok',
  slid: 'text-warn',
  error: 'text-error',
};

/** The server's state as a coloured dot: on the button's icon, and beside the popover's state. */
export function StateDot({ dot, className = '' }: { dot: DeviceDot; className?: string }) {
  return <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASSES[dot]} ${className}`} />;
}

/** How many devices are connected, in the dot's place and tone. */
export function StateCount({
  dot,
  count,
  className = '',
}: {
  dot: DeviceDot;
  count: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={`text-[9px] font-semibold leading-none tabular-nums ${COUNT_CLASSES[dot]} ${className}`}
    >
      {count}
    </span>
  );
}
