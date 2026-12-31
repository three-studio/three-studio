import { useServices, useEditorContext } from '@three-studio/editor';
import { tooltip, toolTone } from '@three-studio/ui';
import { ChevronDown, Smartphone } from 'lucide-react';
import { lazy, Suspense, useRef } from 'react';
import { useStore } from 'zustand';
import { buttonView } from './buttonView';
import { launchOnDevices } from './commands';
import { devices as devicesService } from './service';
import { StateCount, StateDot } from './stateDot';

/** Read the first time it opens, with the QR code's encoder: a window that serves no device starts without them. */
const DevicePopover = lazy(async () => ({ default: (await import('./popover')).DevicePopover }));

/**
 * Runs what is on screen on every device, beside the transport.
 *
 * A split button, as `ToolSplitToggle` is: the body acts and the chevron
 * opens. The act is the one click this exists for — *Launch on Devices* — and
 * the popover is where the link is shown and changed. A dot on the icon
 * carries the server's state — the number of devices connected, once there
 * are some, in the same tone — and the tooltip the link it serves.
 */
export function DeviceButton({ className = '' }: { className?: string }) {
  const context = useEditorContext();
  const services = useServices();
  const anchor = useRef<HTMLDivElement>(null);
  const devices = devicesService.of(services);
  const status = useStore(devices.store, (s) => s.status);
  const open = useStore(devices.store, (s) => s.popoverOpen);
  // Read so that the button re-renders when it changes: whether a launch can
  // run is the open project's question.
  useStore(services.project.store, (s) => s.summary);
  const application = useStore(services.settings.store, (s) => s.application);

  const launch = launchOnDevices;
  const view = buttonView(status, application);

  return (
    // The popover anchors to the whole button, so a click on the body launches
    // without dismissing it.
    <div ref={anchor} className={`flex items-center ${className}`}>
      <button
        type="button"
        aria-label="Launch on Devices"
        {...tooltip(view.title)}
        disabled={!launch.can(context())}
        onClick={() => launch.run(context())}
        className={`relative flex h-7 w-7 items-center justify-center rounded-l-sm transition-colors ${toolTone(false)} disabled:text-ink-dim disabled:hover:bg-transparent`}
      >
        <Smartphone size={15} strokeWidth={1.75} />
        {view.count > 0 ? (
          <StateCount dot={view.dot} count={view.count} className="absolute right-0.5 top-0.5" />
        ) : (
          view.dot !== 'none' && <StateDot dot={view.dot} className="absolute right-1 top-1" />
        )}
      </button>
      <button
        type="button"
        {...tooltip('Devices')}
        aria-label="Devices"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => devices.setPopoverOpen(!open)}
        className={`flex h-7 items-center rounded-r-sm pl-0.5 pr-1 transition-colors ${toolTone(open)}`}
      >
        <ChevronDown size={11} strokeWidth={2} />
      </button>
      {open && (
        <Suspense fallback={null}>
          <DevicePopover anchor={anchor} onClose={() => devices.setPopoverOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
