import { activateCore } from '@three-studio/core';
import { activateRuntime } from '@three-studio/runtime';
import { activateEditor } from '../../src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../src/registries';

/** A window's registries with physics and the player in them, activated as its root does. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  return registries;
}
