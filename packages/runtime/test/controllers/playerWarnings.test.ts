import { createDefaultLayer, noOverrides, physicsLayers, type CollisionLayer, type EntityTemplate } from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { sceneWith, settingsWith } from '../../../core/test/fixtures';
import { AssetCache } from '../../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../../src/assets/AssetResolver';
import { StudioTime } from '../../src/time/StudioTime';
import { World } from '../../src/world/World';
import { block, ground, nest, onLayer, physicsRig, physicsRigOn, player, standInForTheBrowser, takeTheBrowserBack } from '../physics/rig';
import { gameRegistries } from '../physics/registries';
import { withoutPhysics } from '../registries';

/*
 * What a player's author is told of a set-up that leaves it flying, or falling
 * for ever: said beside physics' own lines, by the player rather than by it.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const FLIES = '"Player" has a Player Controller but no Collider, so it flies instead of walking. Add a Collider.';
const NO_GROUND =
  'Nothing but the player has a Collider, so there is no ground to stand on. Add a Collider to whatever the player should walk on.';
const FALLS = `"Player" is on the layer "Player", which touches the layer of no other Collider, so it falls through everything. Tick "Player" against the ground's layer in Project Settings ▸ Physics.`;

/** A Player layer that passes through Default, the ground's. */
const APART: CollisionLayer[] = [createDefaultLayer(), { id: 'player', name: 'Player', ignores: ['default'] }];

/** What a world says of its players: the lines above, and any other naming one. */
function said({ warnings }: World): readonly string[] {
  return warnings.filter((line) => line.includes('"Player"') || line === NO_GROUND);
}

function without(type: string, template: EntityTemplate): EntityTemplate {
  return { ...template, components: template.components.filter((component) => component.type !== type) };
}

describe('the player’s set-up', () => {
  it('says nothing of a player that walks', async () => {
    const rig = await physicsRig([ground(), player([0, 1, 0])]);

    expect(said(rig.world)).toEqual([]);
  });

  it('says a player with no Collider flies, and physics that its Rigid Body touches nothing', async () => {
    const walker = without('collider', player([0, 1, 0]));

    const both = await physicsRig([ground(), walker]);
    const alone = await physicsRig([ground(), without('rigidbody', walker)]);

    // Physics' line first: it is asked before the player is.
    expect(said(both.world)).toEqual([
      '"Player" has a Rigid Body but no Collider, on it or on a child without a body of its own, so nothing can touch it. Add a Collider.',
      FLIES,
    ]);
    expect(said(alone.world)).toEqual([FLIES]);
  });

  it('says there is no ground, counting no collider the player’s body carries', async () => {
    const walker = player([0, 1, 0]);
    const held = block([0, 0, -0.6], [0.4, 0.4, 0.4]);
    nest(walker, held);
    const rig = await physicsRig([walker, held]);

    expect(said(rig.world)).toEqual([NO_GROUND]);
  });

  it('says a player falls through everything when its layer touches no other collider’s', async () => {
    const level = [onLayer(player([0, 1, 0]), 'player'), ground()];
    const touching = APART.map((layer) => ({ ...layer, ignores: [] }));

    const parted = await physicsRig(level, settingsWith([physicsLayers, APART]));
    const ticked = await physicsRig(level, settingsWith([physicsLayers, touching]));

    expect(said(parted.world)).toEqual([FALLS]);
    expect(said(ticked.world)).toEqual([]);
  });

  it('says nothing of a scene with no player, nor of a player in a world with no physics', async () => {
    const empty = await physicsRig([]);
    const flying = await physicsRigOn(withoutPhysics(gameRegistries()))([onLayer(player([0, 1, 0]), 'player')]);

    expect(said(empty.world)).toEqual([]);
    expect(said(flying.world)).toEqual([]);
  });

  it('builds no player in a world handed no element, whose view is the default one', async () => {
    const registries = gameRegistries();
    const world = await World.play({
      time: new StudioTime(),
      document: sceneWith([player([0, 1, 0])]),
      registries: withoutPhysics(registries),
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => world.dispose());

    // No player was built to claim the view.
    expect(world.warnings).toContain('No camera and no player controller; using a default view.');
  });
});
