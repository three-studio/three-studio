import {
  createPhysicsSettings,
  linkedPhysicsMaterial,
  type CollisionLayer,
  type ComponentId,
  type CoreRegistries,
  type EntityId,
  type PhysicsMaterialDef,
} from '@three-studio/core';
import { setComponentNestedField } from '../../commands/sceneCommands';
import { extendPane } from '../../inspector/fields';
import { fitColliderToMesh } from './fit';
import type { ProjectService } from '../../services/project';
import type { EditorServices } from '../../services/services';
import { expandedScene } from '../../state/expansion';

/**
 * Writes the collider's own values out as a physics material and links it, as
 * a mesh's *Save as Asset…* does: the file first, so a failed write leaves the
 * collider on its own values rather than linked to an id that does not exist.
 */
async function extractPhysicsMaterial(
  registries: CoreRegistries,
  services: EditorServices,
  entityId: EntityId,
  componentId: ComponentId,
  material: PhysicsMaterialDef,
): Promise<void> {
  const suggested = expandedScene(registries).scene.entities.get(entityId)?.name ?? 'Collider';
  const name = await services.dialogs.askForText({
    title: 'Save Physics Material as Asset',
    label: 'Name',
    defaultValue: `${suggested} Physics Material`,
    confirmLabel: 'Create',
  });
  if (name === null) return;

  const assetId = await services.assets.createPhysicsMaterial(name, material);
  setComponentNestedField(registries, services.notifications, entityId, componentId, ['materialId'], assetId);
}

/** The project's collision layers, or a new project's while none is open. */
function projectLayers(project: ProjectService): readonly CollisionLayer[] {
  return project.store.getState().project?.settings.physics.layers ?? createPhysicsSettings().layers;
}

/**
 * A collider's pane is derived from its fields. What it adds: fitting its shape
 * to the meshes it rides, the project's layers to choose its own from, and
 * saving its material as an asset or copying a shared one back in.
 */
export const pane = extendPane('collider', {
  // The Layer row lists the project's layers when the pane is built, so the
  // table is part of what the pane is: a layer renamed in Project Settings is
  // another list, built again with the new name.
  paneKey: (_collider, services) => projectLayers(services.project).map(({ id, name }) => `${id}:${name}`).join('|'),
  after: {
    shape: [
      {
        kind: 'action',
        title: 'Fit to Mesh',
        // A mesh collider is its meshes already.
        visibleWhen: (component) => component.type === 'collider' && component.shape.kind !== 'mesh',
        // The edit view's binder: the meshes as it draws them.
        run: ({ registries, services, entityId, componentId }) => {
          const binder = services.viewport.current()?.binder;
          if (binder) fitColliderToMesh(registries, services.notifications, entityId, componentId, binder);
        },
      },
    ],
    // While linked, the rows below show the asset's values and edit its file,
    // for every collider linking it; the collider's own are kept.
    materialId: [
      {
        kind: 'action',
        title: 'Save as Asset…',
        visibleWhen: (component) => component.type === 'collider' && component.materialId === null,
        run: ({ registries, services, entityId, componentId, component }) => {
          if (component.type !== 'collider') return;
          void extractPhysicsMaterial(registries, services, entityId, componentId, component.material);
        },
      },
      {
        kind: 'action',
        title: 'Make Unique',
        visibleWhen: (component) => component.type === 'collider' && component.materialId !== null,
        run: ({ registries, services, entityId, componentId, component }) => {
          if (component.type !== 'collider' || component.materialId === null) return;
          // The shared values copied in before unlinking, so the collider grips
          // as it did. A link the project cannot answer played its own already.
          const { physicsMaterials } = services.assets.store.getState();
          const shared = linkedPhysicsMaterial(component.materialId, physicsMaterials);
          if (shared) {
            setComponentNestedField(registries, services.notifications, entityId, componentId, ['material'], {
              ...shared,
            });
          }
          setComponentNestedField(registries, services.notifications, entityId, componentId, ['materialId'], null);
        },
      },
    ],
  },
  drawers: {
    // Read when the pane is built, which the Inspector does again when the
    // table changes (`paneKey`). A layer the project no longer has is no choice
    // at all: the list selects nothing, and Play says what it collides as
    // meanwhile.
    layer: (row, _collider, services) =>
      row === null
        ? []
        : [
            {
              ...row,
              optionsProvider: () =>
                Object.fromEntries(projectLayers(services.project).map((layer) => [layer.name, layer.id])),
            },
          ],
  },
});
