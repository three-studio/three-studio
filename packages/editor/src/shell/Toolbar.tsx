import { ChevronDown, MonitorPlay, Pause, Play, SkipForward, Square } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { commandById, currentContext } from '../commands/registry';
import { useRegistries } from '../registriesContext';
import { useServices } from '../servicesContext';
import { MenuTrigger, ToolButton } from '@three-studio/ui';
import { useStore } from 'zustand';
import { DeviceButton } from './DeviceButton';
import { buildLayoutMenu } from './layoutMenu';

interface ToolbarProps {
  onResetLayout: () => void;
  /** Rendered on the left: the menus. */
  menuSlot?: ReactNode;
  /** Rendered on the right; the viewport fills it in once the renderer exists (M2). */
  statusSlot?: ReactNode;
}

/**
 * The row under the title bar: the menus on the left, the transport in the
 * middle, the layouts on the right.
 *
 * It does not drag the window. It used to, and a press on it went to the
 * system rather than to the page, so a menu left open above it stayed open.
 * Only the title bar drags now.
 */
export function Toolbar({ onResetLayout, menuSlot, statusSlot }: ToolbarProps) {
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  // Saved layouts are kept in the preferences file and served from memory by
  // the layout service, not by React state, so the menu is rebuilt on demand after
  // a save or a delete.
  const [, setLayoutVersion] = useState(0);

  const registries = useRegistries();
  const services = useServices();
  const playState = useStore(services.play.store, (s) => s.playState);

  const isStopped = playState === 'stopped';
  const transportId = isStopped ? 'play' : 'stop';
  const transport = commandById(transportId);
  const fullScreen = commandById('playFullScreen');
  const pause = commandById('togglePause');
  const step = commandById('stepFrame');
  // The words and verdicts of this render; a click reads its own context, as a
  // gesture is read at the moment it is made.
  const context = currentContext(registries, services);

  return (
    <div className="relative flex shrink-0 items-center gap-0.5 bg-surface-0 px-2">
      {menuSlot}

      {/* Transport sits dead centre regardless of how wide the flanking groups get. */}
      <div className="pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center gap-0.5">
        <div className="pointer-events-auto relative flex items-center gap-0.5">
          {/* One button, and it still picks its own icon — an icon is not
              something the registry carries. What it no longer decides is the
              word and the gesture: `transport.label(…)` and `transport.run(…)`
              are the command's, and a palette says the same word. The key
              in its tooltip is the binding table's, the one the menus print:
              Stop says ⇧Esc, and a rebound key moves with it. */}
          <ToolButton
            icon={isStopped ? Play : Square}
            label={transport.label(context)}
            shortcut={services.shortcuts.hint(transportId)}
            active={!isStopped}
            activeClassName="bg-play/15 text-play"
            takesNoFocus
            onClick={() => transport.run(currentContext(registries, services))}
          />
          {/*
            Three slots, filled differently stopped and running, and always
            three wide. Stop has to land exactly where Play was: the pointer is
            still there, and the next click is often the one that stops.
            Centring two buttons stopped and three running would have moved it
            15 px, and the Device button with it. Pause and Step only exist
            while something runs; stopped, the third slot is kept empty.
          */}
          {isStopped ? (
            <>
              <ToolButton
                icon={MonitorPlay}
                label={fullScreen.label(context)}
                shortcut={services.shortcuts.hint('playFullScreen')}
                takesNoFocus
                onClick={() => fullScreen.run(currentContext(registries, services))}
              />
              <span aria-hidden className="h-7 w-7" />
            </>
          ) : (
            <>
              {/* The commands' words, keys and gestures, as Play's: Pause says
                  Resume while paused, and stays lit. */}
              <ToolButton
                icon={Pause}
                label={pause.label(context)}
                shortcut={services.shortcuts.hint('togglePause')}
                active={playState === 'paused'}
                takesNoFocus
                onClick={() => pause.run(currentContext(registries, services))}
              />
              <ToolButton
                icon={SkipForward}
                label={step.label(context)}
                shortcut={services.shortcuts.hint('stepFrame')}
                hint={step.can(context) ? undefined : 'Pause first'}
                disabled={!step.can(context)}
                takesNoFocus
                onClick={() => step.run(currentContext(registries, services))}
              />
            </>
          )}
          {/* Off the transport's right edge rather than inside it, so the
              transport stays dead centre. */}
          <DeviceButton className="absolute left-full top-0 ml-3" />
        </div>
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-2">
        {statusSlot}
        <MenuTrigger
          open={layoutMenuOpen}
          onToggle={() => setLayoutMenuOpen((open) => !open)}
          onHover={() => undefined}
          onClose={() => setLayoutMenuOpen(false)}
          align="right"
          className="flex h-7 items-center gap-1 rounded-sm px-2 text-2xs hover:bg-surface-3"
          items={buildLayoutMenu(services.layout, services.dialogs, {
            resetToDefault: onResetLayout,
            onChanged: () => setLayoutVersion((version) => version + 1),
          })}
        >
          <span className="flex items-center gap-1">
            Layout
            <ChevronDown size={12} strokeWidth={2} />
          </span>
        </MenuTrigger>
      </div>
    </div>
  );
}
