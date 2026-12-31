import { activateCore } from '@three-studio/core';
import * as physicsCore from '@three-studio/physics/core';
import * as physicsEditor from '@three-studio/physics/editor';
import * as physicsRuntime from '@three-studio/physics/runtime';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dEditor from '@three-studio/render3d/editor';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime } from '@three-studio/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with physics in them, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  physicsCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  physicsRuntime.activate(registries);
  activateEditor(registries);
  render3dEditor.activate(registries);
  physicsEditor.activate(registries);
  return registries;
}
