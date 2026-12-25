import { combineDisposables, documentsOf, type Disposable } from '@three-studio/core';
import {
  defineAssetLoader,
  type AssetHold,
  type BehaviourDefinition,
  type ComponentBehaviour,
  type RuntimeRegistries,
  type World,
} from '@three-studio/runtime';
import type { Object3D } from 'three/webgpu';
// Its own core part, as a module imports `@three-studio/<id>/core`.
import { probeNoteKind, probeSignType, probeTapeKind, type ProbeSign } from './core';

/*
 * The probe's runtime part, as a module writes it: how its files load, and what
 * its component does in a world, against the runtime's entry point alone.
 */

/** A tape's text, read once for all the signs that name it. */
export const tapeLoader = defineAssetLoader<string>({
  id: probeTapeKind.id,
  async load({ url }) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return response.text();
  },
  bytes: (text) => text.length * 2,
});

/** A sign on its entity: it turns, and says its tape, or its note's, once that is read. */
class Sign implements ComponentBehaviour {
  private readonly tape: AssetHold<string> | null;

  constructor(
    sign: ProbeSign,
    private readonly object: Object3D,
    world: World,
  ) {
    const note = sign.note === null ? undefined : documentsOf(world.libraries, probeNoteKind).get(sign.note);
    const tape = sign.tape ?? note?.tape ?? null;
    this.tape = tape === null ? null : world.options.assets.hold(tapeLoader, tape);
    void this.tape?.value.then((text) => void (object.userData['says'] = text));
  }

  update(delta: number): void {
    this.object.rotation.y += delta;
  }

  dispose(): void {
    this.tape?.dispose();
  }
}

const signBehaviour: BehaviourDefinition = {
  id: probeSignType.id,
  // After the player (30) and before the scripts (40), though it registers after both.
  order: 35,
  create: ({ component, object }, world) => (component.type === 'probeSign' ? new Sign(component, object, world) : null),
};

export function activate(registries: RuntimeRegistries): Disposable {
  return combineDisposables([
    registries.assetLoaders.register(tapeLoader),
    registries.behaviours.register(signBehaviour),
  ]);
}
