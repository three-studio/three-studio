import { renderingForceWebGL, renderingMaxPixelRatio } from '@three-studio/core';
import { ChevronDown, Smartphone } from 'lucide-react';
import { useRef } from 'react';
import { currentContext } from '../commands/command';
import { launchOnDevices } from '../commands/deviceCommands';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { useStore } from 'zustand';
import { tooltip, toolTone } from '@three-studio/ui';
import { DevicePopover, StateCount, StateDot } from './DevicePopover';
import { deviceView } from './deviceView';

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
  const registries = useRegistries();
  const services = useServices();
  const anchor = useRef<HTMLDivElement>(null);
  const { devices } = services;
  const status = useStore(devices.store, (s) => s.status);
  const open = useStore(devices.store, (s) => s.popoverOpen);
  const ownLaunch = useStore(devices.store, (s) => s.ownLaunch);
  const liveReloadRefused = useStore(devices.store, (s) => s.liveReloadRefused);
  const capturing = useStore(devices.store, (s) => s.capturing);
  // Read so that the button re-renders when it changes: whether a launch can
  // run is the open project's question.
  useStore(services.project.store, (s) => s.summary);
  // Whether the project forces WebGL2 itself, and its own cap, which rows say.
  const opened = useStore(services.project.store, (s) => s.project !== null);
  const forceWebGL = useStore(services.settings.store, (s) => s.project.get(renderingForceWebGL));
  const maxPixelRatio = useStore(services.settings.store, (s) => s.project.get(renderingMaxPixelRatio));
  // Live reload and the launch options: this person's settings.
  const application = useStore(services.settings.store, (s) => s.application);

  const launch = launchOnDevices;
  const view = deviceView(status, {
    platform: services.host.platform,
    dev: import.meta.env.DEV,
    ownLaunch,
    liveReloadRefused,
    application,
    projectRendering: opened ? { forceWebGL, maxPixelRatio } : null,
    capturing,
  });

  return (
    // The popover anchors to the whole button, so a click on the body launches
    // without dismissing it.
    <div ref={anchor} className={`flex items-center ${className}`}>
      <button
        type="button"
        aria-label="Launch on Devices"
        {...tooltip(view.title)}
        disabled={!launch.can(currentContext(registries, services))}
        onClick={() => launch.run(currentContext(registries, services))}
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
        {...tooltip('Run on Devices')}
        aria-label="Run on Devices"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => devices.setPopoverOpen(!open)}
        className={`flex h-7 items-center rounded-r-sm pl-0.5 pr-1 transition-colors ${toolTone(open)}`}
      >
        <ChevronDown size={11} strokeWidth={2} />
      </button>
      {open && (
        <DevicePopover anchor={anchor} view={view} onClose={() => devices.setPopoverOpen(false)} />
      )}
    </div>
  );
}
