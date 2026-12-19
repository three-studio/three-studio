import { MonitorPlay, Pause, Play, SkipForward, Square } from 'lucide-react';
import { useStore } from 'zustand';
import { play, playFullScreen, stepFrame, stop, togglePause } from '../commands/playCommands';
import { useServices } from '../servicesContext';
import { CommandButton } from './CommandButton';

/**
 * Play and Stop, Play Full Screen, Pause and Step: the commands' words, keys
 * and gestures, each button picking its own icon.
 *
 * Three slots, filled differently stopped and running, and always three wide.
 * Stop has to land exactly where Play was: the pointer is still there, and the
 * next click is often the one that stops. Centring two buttons stopped and three
 * running would have moved it 15 px, and the device button with it. Pause and
 * Step only exist while something runs; stopped, the third slot is kept empty.
 * That geometry is why the transport is one item rather than five.
 */
export function Transport() {
  const playState = useStore(useServices().play.store, (s) => s.playState);

  if (playState === 'stopped') {
    return (
      <>
        <CommandButton command={play.id} icon={Play} takesNoFocus />
        <CommandButton command={playFullScreen.id} icon={MonitorPlay} takesNoFocus />
        <span aria-hidden className="h-7 w-7" />
      </>
    );
  }
  return (
    <>
      {/* Stop where Play was, lit in the play tone while the game runs. */}
      <CommandButton command={stop.id} icon={Square} active activeClassName="bg-play/15 text-play" takesNoFocus />
      {/* Says Resume while paused, and stays lit. */}
      <CommandButton command={togglePause.id} icon={Pause} takesNoFocus />
      <CommandButton
        command={stepFrame.id}
        icon={SkipForward}
        hint={playState === 'paused' ? undefined : 'Pause first'}
        takesNoFocus
      />
    </>
  );
}
