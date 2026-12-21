import { isSceneId, type SceneId } from '@three-studio/core';
import { Field } from '@three-studio/ui';
import { useStore } from 'zustand';
import { useServices } from '../../servicesContext';
import type { DrawerProps } from '../drawer';
import { INPUT } from '../DerivedRow';

/**
 * `scenes.loading`: a scene of the project, or none. A drawer because a scene
 * is no field kind — its row needs the project's scenes, which no field knows.
 */
export function LoadingSceneDrawer({ value, onChange, problem }: DrawerProps<SceneId | null>) {
  const scenes = useStore(useServices().project.store, (s) => s.scenes);
  return (
    <Field label="Loading scene" hint="Shown while another scene loads. It loads first, and the target loads behind it.">
      <select
        value={value ?? ''}
        // Checked where it enters: the value of a <select> is text, and
        // "None" is the empty one.
        onChange={(event) => onChange(isSceneId(event.target.value) ? event.target.value : null)}
        className={INPUT}
      >
        <option value="">None — swap straight over</option>
        {scenes
          // A shadowed file cannot be named: the id resolves to the one that
          // claimed it first.
          .filter((scene) => scene.shadowedBy === null)
          .map((scene) => (
            <option key={scene.id} value={scene.id}>
              {scene.name}
            </option>
          ))}
      </select>
      {problem !== null && <p className="mt-1 text-2xs text-error">{problem}</p>}
    </Field>
  );
}
