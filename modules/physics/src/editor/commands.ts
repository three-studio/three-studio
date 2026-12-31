import { createAssetId, fixedId } from '@three-studio/core';
import { defineCommand, overlayToggle } from '@three-studio/editor';
import { createPhysicsMaterial, physicsMaterialKind } from '@three-studio/physics/core';
import { physicsDebugOverlay } from './PhysicsDebug';

/** The solver's debug view over the running game. */
export const toggleDebug = overlayToggle(physicsDebugOverlay, {
  id: fixedId('command', 'physics.toggleDebug'),
  label: 'Physics',
});

/** Writes no scene, so Play does not refuse it. */
export const newMaterial = defineCommand({
  id: fixedId('command', 'physics.newMaterial'),
  label: () => 'New Physics Material',
  can: () => true,
  run: async ({ services: { assets, dialogs } }) => {
    // Read before the name is asked for: the folder open at the click, whatever is opened meanwhile.
    const { folder } = assets.store.getState();
    const name = await dialogs.askForText({
      title: 'New Physics Material',
      label: 'Name',
      defaultValue: 'Physics Material',
      confirmLabel: 'Create',
    });
    if (!name) return;
    try {
      assets.reveal(await assets.createDocument(physicsMaterialKind, name, createPhysicsMaterial(), createAssetId(), folder));
    } catch (cause) {
      console.error('[assets] could not create the physics material:', cause);
    }
  },
});
