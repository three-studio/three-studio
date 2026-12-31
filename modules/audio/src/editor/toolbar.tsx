import { useServices } from '@three-studio/editor';
import { tooltip } from '@three-studio/ui';
import { Volume2 } from 'lucide-react';
import { useStore } from 'zustand';
import { audioService } from './service';

/**
 * The editor's own audition level, not the project's, in the Project panel's
 * bar because that is where auditioning is done. One audition for the window
 * means it governs the Inspector's ▶ Play just as much as the panel's tiles.
 */
export function AuditionVolume() {
  const { audition } = audioService.of(useServices());
  const volume = useStore(audition.store, (s) => s.volume);
  return (
    <div className="flex shrink-0 items-center gap-1" {...tooltip('Audition volume')}>
      <Volume2 size={12} className="text-ink-muted" />
      <input
        type="range"
        aria-label="Audition volume"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(event) => audition.setVolume(Number(event.target.value))}
        className="h-5 w-12 accent-accent"
      />
    </div>
  );
}
