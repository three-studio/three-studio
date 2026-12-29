import { createEntity, createPrefabDoc, fixedId, prefabKind, setComponentsOf } from '@three-studio/core';
import { colliderType, createColliderShape, rigidbodyType } from '@three-studio/physics/core';
import { createMeshEntity } from '@three-studio/render3d/core';
import * as scriptingCore from '@three-studio/scripting/core';
import * as scriptingRuntime from '@three-studio/scripting/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { held } from '../../../packages/core/test/fixtures';
import { standInForTheBrowser, takeTheBrowserBack } from '../../../packages/runtime/test/worldRig';
import { authoredScripts, playedLog } from '../../scripting/test/authoredScripts';
import { gameRegistries } from './registries';

/*
 * What physics gives a script, end to end: its body and what is under it, read
 * by a script written against the typings, on a crate that falls.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const FALLS = `import { Behaviour, type Entity, type ScriptPropertyDef } from '@three-studio/runtime';

export default class Falls extends Behaviour {
  static properties: Record<string, ScriptPropertyDef> = {
    crate: { type: 'asset', kind: 'prefab' },
  };

  crate = '';
  private frames = 0;
  private placed: Entity | null = null;
  private readonly where = { x: 0, y: 0, z: 0 };

  onStart(): void {
    this.log('start', this.entity.name, this.body.mass > 0);
  }

  onUpdate(): void {
    this.frames += 1;
    this.transform.getWorldPosition(this.where);
    if (this.frames === 1) this.log('rigidbody', this.entity.getComponent('rigidbody')?.bodyType);
    if (this.frames === 5) this.placed = this.world.instantiate(this.crate, { position: { x: 4, y: 5, z: 0 } });
    if (this.frames === 120) this.log('landed', this.where.y < 1, this.placed?.alive);
  }
}
`;

describe('a script on physics’ part of the façade', () => {
  it('compiles against its typings, bundles, and falls as physics has it', { timeout: 60_000 }, async () => {
    const registries = gameRegistries();
    scriptingCore.activate(registries);
    scriptingRuntime.activate(registries);
    const { refused, classes, idOf } = await authoredScripts(registries, { 'Falls.ts': FALLS });
    expect(refused).toBe('');

    const CRATE = fixedId('asset', 'crate');
    const crate = createMeshEntity('box');
    crate.components.push(rigidbodyType.create(), colliderType.createFor(crate.components));
    const prefab = { ...createPrefabDoc('Crate', [crate.entity], crate.entity.id), id: CRATE };
    setComponentsOf(prefab, crate.entity.id, crate.components);

    const ground = createEntity('Ground', [
      { ...colliderType.create(), shape: { ...createColliderShape('box'), size: [40, 1, 40] } },
    ]);
    ground.entity.transform.position = [0, -0.5, 0];
    const hero = createMeshEntity('box');
    hero.entity.name = 'Hero';
    hero.entity.transform.position = [0, 3, 0];
    hero.components.push(
      rigidbodyType.create(),
      colliderType.createFor(hero.components),
      { ...scriptingCore.scriptType.create(), assetId: idOf('Falls'), props: { crate: CRATE } },
    );

    const { logged, warnings } = await playedLog(registries, {
      templates: [ground, hero],
      classes,
      libraries: new Map([held(prefabKind, new Map([[CRATE, prefab]]))]),
    });

    expect(logged).toEqual(['[Hero] start Hero true', '[Hero] rigidbody dynamic', '[Hero] landed true true']);
    expect(warnings).toEqual([]);
  });
});
