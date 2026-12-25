import { entitiesWith, findComponent, findComponents, fixedId, hasComponent } from '@three-studio/core';
import { layersTouch, physicsBodies, physicsLayers } from '@three-studio/physics/core';
import { physicsOf } from '@three-studio/physics/runtime';
import type { SubsystemDefinition, World } from '@three-studio/runtime';

/**
 * What a player's author should be told, and nothing else: each player is a
 * behaviour, and what moves it is there. Said right after physics has said its
 * own.
 */
export const playerSubsystem: SubsystemDefinition = {
  id: fixedId('subsystem', 'player-controller'),
  order: 25,
  create: (world) => ({ diagnose: () => playerProblems(world), dispose: () => undefined }),
};

/** The set-ups that leave a player flying, or falling for ever: nothing else says why. */
function playerProblems(world: World): readonly string[] {
  const { document: scene, options } = world;
  const players = new Set(entitiesWith(scene, 'playerController'));
  // With no physics every player flies, whatever it stands on.
  if (players.size === 0 || physicsOf(world) === null) return [];
  const problems: string[] = [];

  // Its own collider: a character sweeps that one, never one riding its body
  // from a child.
  for (const entityId of players) {
    const entity = scene.entities.get(entityId);
    if (!entity || hasComponent(scene, entityId, 'collider')) continue;
    problems.push(
      `"${entity.name}" has a Player Controller but no Collider, so it flies instead of walking. Add a Collider.`,
    );
  }

  // Over the bodies physics builds, so that the two cannot disagree. A player's
  // own capsule is not something to stand on, nor is anything riding the
  // player's body, which moves with it: counted, a scene whose only collider
  // was the player's said nothing while the player fell for ever.
  const bodies = [...physicsBodies(scene)];
  if (!bodies.some(([bodyId, carried]) => carried.length > 0 && !players.has(bodyId))) {
    problems.push(
      'Nothing but the player has a Collider, so there is no ground to stand on. Add a Collider to whatever the player should walk on.',
    );
    return problems;
  }

  // Nor is a sensor, nor a collider whose layer the player's passes through:
  // unticking a pair while trying the matrix out is the quickest way to a
  // player that falls for ever.
  const layers = options.settings.get(physicsLayers);
  const solid = bodies.flatMap(([bodyId, carried]) =>
    carried
      .flatMap((entityId) => findComponents(scene, entityId, 'collider'))
      .filter((collider) => !collider.isSensor)
      .map(({ layer }) => ({ bodyId, layer })),
  );
  for (const entityId of players) {
    const entity = scene.entities.get(entityId);
    // The one its character sweeps.
    const own = findComponent(scene, entityId, 'collider');
    if (!entity || !own) continue;
    if (solid.some(({ bodyId, layer }) => bodyId !== entityId && layersTouch(layers, own.layer, layer))) continue;
    const name = layers.find((layer) => layer.id === own.layer)?.name ?? 'Default';
    problems.push(
      `"${entity.name}" is on the layer "${name}", which touches the layer of no other Collider, so it falls through everything. Tick "${name}" against the ground's layer in Project Settings ▸ Physics.`,
    );
  }
  return problems;
}
