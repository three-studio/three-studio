import { fixedId } from '@three-studio/core';
import { defineCommand } from '@three-studio/editor';
import { callHost } from '@three-studio/host-api';
import { SCRIPT_CHANNELS } from '@three-studio/scripting/host-api';

/** Writes no scene, so Play does not refuse it. */
export const newScript = defineCommand({
  id: fixedId('command', 'scripting.newScript'),
  label: () => 'New Script',
  can: () => true,
  run: async ({ services: { assets, dialogs, host } }) => {
    // Read before the name is asked for: the folder open at the click, whatever is opened meanwhile.
    const { folder } = assets.store.getState();
    const name = await dialogs.askForText({
      title: 'New Script',
      label: 'Class name',
      defaultValue: 'NewScript',
      confirmLabel: 'Create',
      validate: (value) =>
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim())
          ? null
          : 'A script name becomes a class name: letters, digits and underscores only.',
    });
    if (!name) return;
    try {
      await callHost(host, SCRIPT_CHANNELS.create, name, folder);
    } catch (cause) {
      console.error('[scripts] could not create the script:', cause);
    }
  },
});
