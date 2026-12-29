import { activateCore } from '@three-studio/core';
import { activateRuntime } from '@three-studio/runtime';
import * as waterCore from '@three-studio/water/core';
import * as waterEditor from '@three-studio/water/editor';
import * as waterRuntime from '@three-studio/water/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with water in them, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  waterCore.activate(registries);
  activateRuntime(registries);
  waterRuntime.activate(registries);
  activateEditor(registries);
  waterEditor.activate(registries);
  return registries;
}
