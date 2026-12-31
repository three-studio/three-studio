import { activateCore } from '@three-studio/core';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsEditor from '@three-studio/physics/editor';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as playerControllerCore from '@three-studio/player-controller/core';
import * as playerControllerEditor from '@three-studio/player-controller/editor';
import * as playerControllerRuntime from '@three-studio/player-controller/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dEditor from '@three-studio/render3d/editor';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime } from '@three-studio/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with the player in them, activated as its root does: layer by layer, the kernel first, then physics. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  physicsCore.activate(registries);
  playerControllerCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  physicsRuntime.activate(registries);
  playerControllerRuntime.activate(registries);
  activateEditor(registries);
  render3dEditor.activate(registries);
  physicsEditor.activate(registries);
  playerControllerEditor.activate(registries);
  return registries;
}
