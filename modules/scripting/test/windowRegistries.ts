import { activateCore } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dEditor from '@three-studio/render3d/editor';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime } from '@three-studio/runtime';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingEditor from '@three-studio/scripting/editor';
import * as scriptingRuntime from '@three-studio/scripting/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with scripts in them, and what they stand beside, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  render3dCore.activate(registries);
  scriptingCore.activate(registries);
  activateRuntime(registries);
  render3dRuntime.activate(registries);
  scriptingRuntime.activate(registries);
  activateEditor(registries);
  render3dEditor.activate(registries);
  scriptingEditor.activate(registries);
  return registries;
}
