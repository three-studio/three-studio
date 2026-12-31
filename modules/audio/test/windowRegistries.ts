import * as audioCore from '@three-studio/audio/core';
import * as audioEditor from '@three-studio/audio/editor';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore } from '@three-studio/core';
import * as render3dCore from '@three-studio/render3d/core';
import * as render3dEditor from '@three-studio/render3d/editor';
import * as render3dRuntime from '@three-studio/render3d/runtime';
import { activateRuntime } from '@three-studio/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with audio in them, and what it stands beside, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  audioCore.activate(registries);
  render3dCore.activate(registries);
  activateRuntime(registries);
  audioRuntime.activate(registries);
  render3dRuntime.activate(registries);
  activateEditor(registries);
  audioEditor.activate(registries);
  render3dEditor.activate(registries);
  return registries;
}
