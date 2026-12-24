import * as audioCore from '@three-studio/audio/core';
import * as audioEditor from '@three-studio/audio/editor';
import * as audioRuntime from '@three-studio/audio/runtime';
import { activateCore } from '@three-studio/core';
import { activateRuntime } from '@three-studio/runtime';
// By path, not through the editor's entry point: that one mounts the application, and reads `window` as it loads.
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';

/** A window's registries with audio in them, activated as its root does: layer by layer, the kernel first. */
export function windowRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  audioCore.activate(registries);
  activateRuntime(registries);
  audioRuntime.activate(registries);
  activateEditor(registries);
  audioEditor.activate(registries);
  return registries;
}
