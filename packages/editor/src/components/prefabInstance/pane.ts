import { instanceInfo } from '../../commands/prefabCommands';
import { contextFor, contextForAsset } from '../../commands/command';
import { revealAsset } from '../../commands/assetCommands';
import {
  applyPrefabOverrides,
  createPrefabVariant,
  revertPrefabOverrides,
  selectPrefabInstances,
  unpackPrefab,
} from '../../commands/prefabCommands';
import { extendPane } from '../../inspector/fields';

/*
 * Every action here that the hierarchy's context menu also offers goes through
 * the registry, and that is what stopped the two disagreeing: Apply and Revert
 * Overrides were live buttons here while the hierarchy greyed them on an
 * instance with no overrides, and Show in Project was live while the hierarchy
 * greyed it on a missing prefab. Pressing any of those did nothing.
 *
 * The buttons are still not *drawn* greyed — Tweakpane builds each one once, and
 * keeping its enabled state current would mean subscribing the Inspector to
 * every mutation, which was measured and refused: a cube being dragged refreshed
 * another's Inspector 60 times a second. What they no longer do is disagree
 * about the outcome: `run` re-checks `can()`.
 */

/**
 * A prefab instance's pane is derived from its fields: the prefab it places.
 * What it adds, after it, is everything that can be done with that prefab.
 */
export const pane = extendPane('prefabInstance', {
  after: {
    assetId: [
      {
        kind: 'action',
        title: 'Open Prefab',
        // Where a change to the prefab itself is made — adding a child, or
        // overriding something a scene cannot reach because it sits two
        // prefabs deep.
        run: ({ services, entityId }) => {
          const info = instanceInfo(services, entityId);
          if (info && !info.missing && info.assetId !== null) services.documents.openPrefab(info.assetId);
        },
      },
      {
        kind: 'action',
        title: 'Create Variant…',
        run: ({ registries, services, entityId }) =>
          createPrefabVariant.run(contextFor(registries, services, [entityId])),
      },
      {
        kind: 'action',
        title: 'Show in Project',
        run: ({ registries, services, entityId }) => {
          const info = instanceInfo(services, entityId);
          if (info && info.assetId !== null) {
            revealAsset.run(contextForAsset(registries, services, info.assetId));
          }
        },
      },
      {
        kind: 'action',
        // Reads the count, so pressing Apply is an informed decision rather
        // than a hope.
        title: 'Select All Instances',
        run: ({ registries, services, entityId }) =>
          selectPrefabInstances.run(contextFor(registries, services, [entityId])),
      },
      {
        kind: 'action',
        title: 'Apply Overrides',
        // The other half of the prefab loop: an instance is where an edit is
        // convenient to make, and this is what sends it to every other copy.
        run: ({ registries, services, entityId }) =>
          applyPrefabOverrides.run(contextFor(registries, services, [entityId])),
      },
      {
        kind: 'action',
        title: 'Revert Overrides',
        run: ({ registries, services, entityId }) =>
          revertPrefabOverrides.run(contextFor(registries, services, [entityId])),
      },
      {
        kind: 'action',
        title: 'Unpack',
        // Unity's "Unpack Prefab": the contents become ordinary entities and
        // stop following the asset. One-way, which is why it is a button and
        // not a checkbox.
        run: ({ registries, services, entityId }) => unpackPrefab.run(contextFor(registries, services, [entityId])),
      },
    ],
  },
});
