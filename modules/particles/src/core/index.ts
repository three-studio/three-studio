import type { CoreRegistries, Disposable } from '@three-studio/core';
import type { ParticleEmitterComponent } from './schema';
import { particleEmitterType } from './type';

/*
 * Particles, the core part: the component type, as data.
 *
 * The first module, and the shape the others follow. Nothing in the kernel
 * names this type: it is added to the document's types from here, registered
 * by `activate`, and a build without this folder reads a scene that holds an
 * emitter as holding a component of a type it does not define — kept as found.
 */

declare module '@three-studio/core' {
  interface ComponentTypes {
    particleEmitter: ParticleEmitterComponent;
  }
}

/** Registers the particle emitter type. Disposing takes it out again. */
export function activate(registries: CoreRegistries): Disposable {
  return registries.components.register(particleEmitterType);
}

export { particleEmitterSchema } from './schema';
export { particleEmitterType };
export type { ParticleEmitterComponent };
