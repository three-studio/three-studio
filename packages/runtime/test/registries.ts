import { activateCore } from '@three-studio/core';
import * as samplesCore from '../../../test/samples/core';
import * as samplesRuntime from '../../../test/samples/runtime';
import { playerSubsystem } from '../src/controllers/playerSubsystem';
import { physicsSubsystem } from '../src/physics/physicsSubsystem';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '../src/registries';
import type { SubsystemDefinition } from '../src/world/World';

/**
 * The runtime's registries with the kernel's built-ins in them, as a root
 * makes them, and neither physics nor the player: what they do is their own
 * tests' to hold, on `physics/registries.ts`.
 *
 * A test file holds one at its top and hands it to whatever it builds. A test
 * that registers something of its own makes registries of its own, so what it
 * adds reaches no other test.
 */
export function builtInRegistries(): RuntimeRegistries {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  activateRuntime(registries);
  const { subsystems } = withoutPhysics(registries);
  return { ...registries, subsystems: subsystemsOf(subsystems.values().filter((each) => each !== playerSubsystem)) };
}

/** The same with the samples in them: a beacon, a relay, and what runs both. */
export function sampledRegistries(): RuntimeRegistries {
  const registries = builtInRegistries();
  samplesCore.activate(registries);
  samplesRuntime.activate(registries);
  return registries;
}

/**
 * The same registries with physics left out: a world built from them runs no
 * physics, as a test not about it wants — Rapier is the one slow thing to load.
 */
export function withoutPhysics(registries: RuntimeRegistries): RuntimeRegistries {
  const kept = registries.subsystems.values().filter((subsystem) => subsystem !== physicsSubsystem);
  return { ...registries, subsystems: subsystemsOf(kept) };
}

/** These subsystems alone, in the registry a root makes them: by the rank each declares. */
export function subsystemsOf(definitions: readonly SubsystemDefinition[]): RuntimeRegistries['subsystems'] {
  const { subsystems } = createRuntimeRegistries();
  for (const definition of definitions) subsystems.register(definition);
  return subsystems;
}
