import type { AssetKindBackend } from '@three-studio/project';

/**
 * A clip: what it turned out to be is a window's to say, which is what decodes
 * sound, so there is nothing here to say it with. What a sidecar holds of a
 * file since replaced is the old one's length, and unknown is better than wrong:
 * it is what every clip nobody has imported through the dialog says.
 */
export const audioBackend: AssetKindBackend = {
  id: 'audio',
  settle: async (_file, settings) => (settings.kind === 'audio' ? { ...settings, facts: null } : settings),
};
