import { activateCore } from '@three-studio/core';
import * as devicesCore from '@three-studio/devices/core';
import * as devicesEditor from '@three-studio/devices/editor';
import { activateRuntime } from '@three-studio/runtime';
import { activateEditor } from '../../../packages/editor/src/activate';
import { createEditorRegistries, type EditorRegistries } from '../../../packages/editor/src/registries';
import * as samplesCore from '../../../test/samples/core';
import * as samplesEditor from '../../../test/samples/editor';
import * as samplesRuntime from '../../../test/samples/runtime';

/** A window's registries with the devices in them, activated as its root does: layer by layer, the kernel first. */
export function builtInRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  devicesCore.activate(registries);
  activateRuntime(registries);
  activateEditor(registries);
  devicesEditor.activate(registries);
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
