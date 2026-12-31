import type { SceneEntry, SceneId } from '@three-studio/core';

/**
 * A profile's scenes, in the project's order: ticked to ship, the first ticked
 * the entry, a persistent scene marked — the build ships it whatever is
 * ticked. Apart from the dialog, which floats above the window, so that its
 * rows render on their own.
 */
export function ProfileScenes({
  known,
  startScene,
  ticked,
  persistent,
  onChange,
}: {
  readonly known: readonly SceneEntry[];
  /** The project's, marked when it is not ticked: the game then starts elsewhere than Play does. */
  readonly startScene: SceneId;
  readonly ticked: readonly SceneId[];
  readonly persistent: readonly SceneId[];
  onChange(scenes: SceneId[]): void;
}) {
  return (
    <div className="rounded-xs border border-line-soft bg-surface-0">
      {known.map((scene) => {
        const checked = ticked.includes(scene.id);
        const isEntry = checked && ticked[0] === scene.id;
        return (
          <label
            key={scene.id}
            className="flex items-center gap-2 border-b border-line-soft/40 px-2 py-1.5 last:border-b-0"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => {
                // Kept in the project's own order, so the entry point
                // does not change with the order things were ticked.
                const next = known
                  .filter((candidate) =>
                    candidate.id === scene.id
                      ? event.target.checked
                      : ticked.includes(candidate.id),
                  )
                  .map((candidate) => candidate.id);
                onChange(next);
              }}
            />
            <span className="flex-1 truncate text-2xs text-ink">{scene.name}</span>
            {isEntry && <span className="text-2xs text-ink-dim">entry</span>}
            {persistent.includes(scene.id) && <span className="text-2xs text-ink-dim">persistent</span>}
            {scene.id === startScene && !checked && <span className="text-2xs text-warn">start scene</span>}
          </label>
        );
      })}
    </div>
  );
}
