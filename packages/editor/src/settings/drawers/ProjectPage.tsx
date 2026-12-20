import { Field, tooltip } from '@three-studio/ui';
import { useStore } from 'zustand';
import { contextForScene } from '../../commands/command';
import { isStartScene } from '../../commands/sceneFiles';
import { setStartScene } from '../../commands/sceneFileCommands';
import { useRegistries } from '../../registriesContext';
import { useServices } from '../../servicesContext';

/**
 * The Project page's top: what the project is rather than how it behaves —
 * its name, the engine it was made with, its scenes and the one a build
 * starts on. None is a setting: the start scene is `project.json`'s own.
 */
export function ProjectPage() {
  const registries = useRegistries();
  const services = useServices();
  const project = useStore(services.project.store, (s) => s.project);
  const scenes = useStore(services.project.store, (s) => s.scenes);
  if (project === null) return null;
  return (
    <>
      <Field label="Name">
        <p className="py-1 text-2xs text-ink">{project.name}</p>
      </Field>
      <Field label="Engine version">
        <p className="py-1 text-2xs text-ink-muted">{project.engineVersion}</p>
      </Field>
      <Field label="Scenes" hint="Every scene in the project. The start scene is the one a build opens on.">
        <div className="flex flex-col gap-px py-1">
          {scenes.map((scene) => (
            <label
              key={scene.path}
              className="flex cursor-pointer items-center gap-2 rounded-xs px-1 py-0.5 text-2xs text-ink hover:bg-surface-3"
            >
              <input
                type="radio"
                name="startScene"
                checked={isStartScene(scene, project.startScene)}
                // Nothing can start on a file whose id another file already
                // claims: the reference would resolve to that other one.
                disabled={scene.shadowedBy !== null}
                // Written straight through rather than into the draft: it is
                // a property of the project, not of its settings.
                onChange={() => setStartScene.run(contextForScene(registries, services, scene.id))}
              />
              <span className="flex-1">{scene.name}</span>
              {/* Keyed and labelled by path, because two files can be one
                  scene as far as every reference is concerned, and the path is
                  the only thing that tells them apart. */}
              <span className="text-ink-muted">{scene.path}</span>
              {scene.shadowedBy !== null && (
                <span className="text-warn" {...tooltip(`Same id as ${scene.shadowedBy}`)}>
                  duplicate id
                </span>
              )}
            </label>
          ))}
        </div>
      </Field>
    </>
  );
}
