import { activateCore } from '@three-studio/core';
import * as samplesCore from '../../../test/samples/core';
import * as samplesRuntime from '../../../test/samples/runtime';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '../src/registries';
import type { SubsystemDefinition } from '../src/world/World';

/**
 * The runtime's registries with the kernel's built-ins in them, as a root
 * makes them.
 *
 * A test file holds one at its top and hands it to whatever it builds. A test
 * that registers something of its own makes registries of its own, so what it
 * adds reaches no other test.
 */
export function builtInRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  activateRuntime(registries);
  return registries;
}

/** The same with the samples in them, and what draws, simulates and runs each. */
export function sampledRegistries(): RuntimeRegistries {
  const registries = builtInRegistries();
  samplesCore.activate(registries);
  samplesRuntime.activate(registries);
  return registries;
}

/** These subsystems alone, in the registry a root makes them: by the rank each declares. */
export function subsystemsOf(definitions: readonly SubsystemDefinition[]): RuntimeRegistries['subsystems'] {
  const { subsystems } = createRuntimeRegistries();
  for (const definition of definitions) subsystems.register(definition);
  return subsystems;
}
