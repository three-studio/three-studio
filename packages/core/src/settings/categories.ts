import { fixedId } from '../ids';

/*
 * The kernel's settings categories: the pages its settings are shown on. The
 * editor registers each with its label and its order; a module's settings name
 * a category of their own, prefixed by its id.
 */

export const PROJECT_CATEGORY = fixedId('settingsCategory', 'project');
export const RENDERING_CATEGORY = fixedId('settingsCategory', 'rendering');
export const PHYSICS_CATEGORY = fixedId('settingsCategory', 'physics');
export const EDITOR_CATEGORY = fixedId('settingsCategory', 'editor');
export const DEVICES_CATEGORY = fixedId('settingsCategory', 'devices');
export const SHORTCUTS_CATEGORY = fixedId('settingsCategory', 'shortcuts');
