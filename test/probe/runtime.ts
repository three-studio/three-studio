import {
  checked,
  checks,
  combineDisposables,
  decodeJson,
  documentsOf,
  idMapOf,
  isAssetId,
  recordDecoder,
  unwrap,
  type AssetId,
  type Disposable,
} from '@three-studio/core';
import {
  defineAssetLoader,
  type AssetHold,
  type BehaviourDefinition,
  type BundleLoaderDefinition,
  type ComponentBehaviour,
  type RuntimeRegistries,
  type World,
} from '@three-studio/runtime';
import type { Object3D } from 'three/webgpu';
// Its own core part, as a module imports `@three-studio/<id>/core`.
import { probeCueKind, probeNoteKind, probeSignType, probeTapeKind, type ProbeSign } from './core';

/*
 * The probe's runtime part, as a module writes it: how its files load, and what
 * its component does in a world, against the runtime's entry point alone.
 */

/** The text of the file at `url`. */
export async function textAt(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

/** A tape's text, read once for all the signs that name it. */
export const tapeLoader = defineAssetLoader<string>({
  id: probeTapeKind.id,
  load: ({ url }) => textAt(url),
  bytes: (text) => text.length * 2,
});

/** What every cue of a game says: what its kind's one file gives, told by this class where a sign reads it. */
export class CueSheet {
  constructor(readonly says: ReadonlyMap<AssetId, string>) {}
}

const decodeCues = recordDecoder(checks.assetId, checked(checks.string));

const cueLoader: BundleLoaderDefinition = {
  id: probeCueKind.id,
  async load(url) {
    const file = unwrap(decodeJson(await textAt(url)), url);
    return new CueSheet(idMapOf(unwrap(decodeCues(file, []), url), isAssetId));
  },
};

/** What this cue says in this world, or `null` for none and for one its game was not handed. */
function cueIn(world: World, cue: AssetId | null): string | null {
  const sheet = world.bundles.get(probeCueKind.id);
  return cue !== null && sheet instanceof CueSheet ? (sheet.says.get(cue) ?? null) : null;
}

/** A sign on its entity: it turns, and says its cue, or its tape, or its note's, once that is read. */
class Sign implements ComponentBehaviour {
  private readonly tape: AssetHold<string> | null;

  constructor(
    sign: ProbeSign,
    private readonly object: Object3D,
    world: World,
  ) {
    object.userData['says'] = cueIn(world, sign.cue);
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
    registries.bundleLoaders.register(cueLoader),
    registries.behaviours.register(signBehaviour),
  ]);
}
