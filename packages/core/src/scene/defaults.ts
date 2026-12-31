import { SCENE_FORMAT_VERSION } from '../constants';
import { createSceneId } from '../ids';
import type { CoreRegistries } from '../registries';
import { insertEntity } from './graph';
import type { SceneDoc } from './schema';
import type { StarterDefinition } from './starter';

/**
 * A scene with nothing in it: what Prefab Mode, a world and a test start from.
 * A person's starts from what each core part gives it (`createNewScene`).
 *
 * New scenes used to start with an empty entity called `Scene` at the root,
 * where scripts that belong to the level rather than to a thing in it were
 * meant to go. It read as the scene itself, and it was an ordinary entity that
 * nothing protected, so deleting it changed nothing at all. The Hierarchy now
 * names the scene in a line of its own, which is not an entity. A level script
 * goes on an Empty, the way Unity puts one on a GameManager: still an entity,
 * so `this.entity` and `this.transform` are never null for it, which is what
 * letting the scene itself carry scripts would cost.
 *
 * Scenes that have one keep it, untouched. It is the author's entity: it may
 * carry scripts, a script property may name it by id, and nothing could find
 * it but its name.
 *
 * It has to stay empty: Prefab Mode borrows it, and a stray entity here would
 * appear inside every prefab.
 */
export function createEmptyScene(name = 'Main'): SceneDoc {
  return {
    version: SCENE_FORMAT_VERSION,
    id: createSceneId(),
    name,
    entities: new Map(),
    components: new Map(),
    unknownComponents: new Map(),
    rootOrder: [],
  };
}

/** The scene a brand new project opens with: what each core part has it start with, every scene or that one alone. */
export function createStarterScene({ starters }: Pick<CoreRegistries, 'starters'>): SceneDoc {
  return startedWith(createEmptyScene(), starters.values());
}

/** Any other new scene: what each core part has every scene start with. */
export function createNewScene({ starters }: Pick<CoreRegistries, 'starters'>, name: string): SceneDoc {
  return startedWith(createEmptyScene(name), starters.values().filter(({ scenes }) => scenes === 'every'));
}

function startedWith(scene: SceneDoc, starters: readonly StarterDefinition[]): SceneDoc {
  for (const starter of starters) {
    for (const template of starter.entities()) insertEntity(scene, template);
  }
  return scene;
}
