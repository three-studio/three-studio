import { activateCore } from '@three-studio/core';
import * as playerControllerCore from '@three-studio/player-controller/core';
import * as playerControllerEditor from '@three-studio/player-controller/editor';
import * as playerControllerRuntime from '@three-studio/player-controller/runtime';
import { activateRuntime } from '@three-studio/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with the player in them, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  playerControllerCore.activate(registries);
  activateRuntime(registries);
  playerControllerRuntime.activate(registries);
  activateEditor(registries);
  playerControllerEditor.activate(registries);
  return registries;
}
