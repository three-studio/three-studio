import { activateCore } from '@three-studio/core';
import { activateRuntime } from '@three-studio/runtime';
import * as samplesCore from '../../../test/samples/core';
import * as samplesRuntime from '../../../test/samples/runtime';
import { builtInRegistries as gameRegistries } from '../../runtime/test/registries';
import { activateEditor } from '../src/activate';
import { createEditorRegistries, type EditorRegistries } from '../src/registries';

/**
 * The editor window's registries with the kernel's built-ins in them, as its
 * composition root makes them, whose worlds run neither physics nor the player:
 * what they do is their own tests' to hold, on `physics/windowRegistries.ts`.
 *
 * A test file holds one at its top and hands it to whatever it builds. A test
 * that registers something of its own makes registries of its own, so what it
 * adds reaches no other test.
 */
export function builtInRegistries(): EditorRegistries {
  const registries = createEditorRegistries();
  activateCore(registries);
  activateRuntime(registries);
  activateEditor(registries);
  return { ...registries, subsystems: gameRegistries().subsystems };
}

/** The same with the samples in them: a beacon, a relay, their two kinds of asset, and what runs both. */
export function sampledRegistries(): EditorRegistries {
  const registries = builtInRegistries();
  samplesCore.activate(registries);
  samplesRuntime.activate(registries);
  return registries;
}
