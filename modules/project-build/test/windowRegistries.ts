import { activateCore } from '@three-studio/core';
import * as projectBuildCore from '@three-studio/project-build/core';
import * as projectBuildEditor from '@three-studio/project-build/editor';
import { activateRuntime } from '@three-studio/runtime';
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';
import * as samplesCore from '../../../test/samples/core';
import * as samplesEditor from '../../../test/samples/editor';
import * as samplesRuntime from '../../../test/samples/runtime';

/** A window's registries with the build in them, activated as its root does: layer by layer, the kernel first. */
export function builtInRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  projectBuildCore.activate(registries);
  activateRuntime(registries);
  activateEditor(registries);
  projectBuildEditor.activate(registries);
  return registries;
}

/** The same with the samples in them, what draws, simulates and runs each, and how the editor shows them. */
export function sampledRegistries(): EditorRegistries {
  const registries = builtInRegistries();
  samplesCore.activate(registries);
  samplesRuntime.activate(registries);
  samplesEditor.activate(registries);
  return registries;
}
