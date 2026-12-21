import { findScene, isSceneId, type SceneEntry, type SceneId } from '@three-studio/core';
import { Field, tooltip } from '@three-studio/ui';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { useStore } from 'zustand';
import { useServices } from '../../servicesContext';
import type { DrawerProps } from '../drawer';
import { INPUT } from '../DerivedRow';

const ROW_BUTTON = 'rounded-sm p-1 text-ink-dim hover:bg-surface-3 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent';

/**
 * `scenes.persistent`: scenes of the project, in the order they load. A drawer
 * because a scene is no field kind — its rows need the project's scenes, which
 * no field knows.
 */
export function PersistentScenesDrawer({ value, onChange, problem }: DrawerProps<SceneId[]>) {
  const scenes = useStore(useServices().project.store, (s) => s.scenes);
  return (
    <Field label="Persistent scenes" hint="Loaded beside every scene, in this order, and started before the first one. A switch keeps them.">
      <PersistentScenesList listed={value} scenes={scenes} onChange={onChange} />
      {problem !== null && <p className="mt-1 text-2xs text-error">{problem}</p>}
    </Field>
  );
}

/**
 * The listed scenes, each with Up, Down and Remove, then a select adding one
 * not listed yet. Apart from the drawer so that it reads nothing but its props.
 */
export function PersistentScenesList({
  listed,
  scenes,
  onChange,
}: {
  readonly listed: readonly SceneId[];
  readonly scenes: readonly SceneEntry[];
  onChange(value: SceneId[]): void;
}) {
  // A shadowed file cannot be named: the id resolves to the one that claimed it first.
  const addable = scenes.filter((scene) => scene.shadowedBy === null && !listed.includes(scene.id));
  return (
    <div className="flex flex-col gap-1">
      {listed.map((id, index) => {
        // Kept until removed: a scene deleted in the Finder, or an id written
        // by hand, is said at the game's start and at an export, not dropped here.
        const name = findScene(scenes, id)?.name ?? null;
        const label = name ?? 'Missing scene';
        return (
          <div key={`${index}:${id}`} className="flex items-center gap-1.5">
            <span className={`flex-1 truncate py-1 text-2xs ${name === null ? 'text-warn' : 'text-ink'}`} {...tooltip(id)}>
              {name ?? `Missing scene (${id})`}
            </span>
            <button
              type="button"
              aria-label={`Move ${label} up`}
              disabled={index === 0}
              onClick={() => onChange(swapped(listed, index, index - 1))}
              className={ROW_BUTTON}
            >
              <ChevronUp size={11} />
            </button>
            <button
              type="button"
              aria-label={`Move ${label} down`}
              disabled={index === listed.length - 1}
              onClick={() => onChange(swapped(listed, index, index + 1))}
              className={ROW_BUTTON}
            >
              <ChevronDown size={11} />
            </button>
            <button
              type="button"
              aria-label={`Remove ${label}`}
              onClick={() => onChange(listed.filter((_, at) => at !== index))}
              className="rounded-sm p-1 text-ink-dim hover:bg-surface-3 hover:text-error"
            >
              <Trash2 size={11} />
            </button>
          </div>
        );
      })}
      <select
        aria-label="Add a persistent scene"
        value=""
        disabled={addable.length === 0}
        // Checked where it enters: the value of a <select> is text.
        onChange={(event) => {
          const id = event.target.value;
          if (isSceneId(id)) onChange([...listed, id]);
        }}
        className={INPUT}
      >
        <option value="">{addable.length === 0 ? 'Every scene is listed' : 'Add a scene…'}</option>
        {addable.map((scene) => (
          <option key={scene.id} value={scene.id}>
            {scene.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** `list` with the items at `a` and `b` swapped; as it is when either is out of it. */
function swapped(list: readonly SceneId[], a: number, b: number): SceneId[] {
  const first = list[a];
  const second = list[b];
  if (first === undefined || second === undefined) return [...list];
  return list.map((id, at) => (at === a ? second : at === b ? first : id));
}
