import {
  activateCore,
  createLightEntity,
  createMeshEntity,
  createPrefabDoc,
  fixedId,
  prefabKind,
  scriptType,
  setComponentsOf,
} from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries } from '@three-studio/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { held } from '../../../packages/core/test/fixtures';
import { standInForTheBrowser, takeTheBrowserBack } from '../../../packages/runtime/test/physics/rig';
import { authoredScripts, playedLog } from './authoredScripts';

/*
 * A script on the façade, end to end. Every member of the kernel's is used once
 * — the handle, the transform, a component read, written, added and removed, a
 * spawn, a placement and a destroy, a message and its reply, and the escape
 * hatch — and what the scripts logged is what the façade promised. What a
 * feature gives a script is its own tests' to hold.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

const FACADE = `import { Behaviour, type Entity, type Message, type ScriptPropertyDef } from '@three-studio/runtime';

export default class Facade extends Behaviour {
  static properties: Record<string, ScriptPropertyDef> = {
    crate: { type: 'asset', kind: 'prefab' },
    door: { type: 'entity' },
  };

  crate = '';
  door = '';
  private frames = 0;
  private spark: Entity | null = null;
  private placed: Entity | null = null;
  private readonly where = { x: 0, y: 0, z: 0 };
  private readonly mouse = { x: 0, y: 0 };

  onStart(): void {
    this.log('start', this.entity.name, this.entity.object3D !== null);
  }

  onUpdate(): void {
    this.frames += 1;
    this.input.consumeMouseDelta(this.mouse);
    this.transform.getWorldPosition(this.where);
    if (this.frames === 1) this.log('mesh', this.entity.getComponent('mesh')?.geometry.kind);
    if (this.frames === 2) this.log('added', this.entity.addComponent('light')?.type);
    if (this.frames === 3) {
      const light = this.entity.getComponent('light');
      this.log('set', light !== null && this.entity.setComponent({ ...light, intensity: 3 }));
    }
    if (this.frames === 4) {
      const light = this.entity.getComponent('light');
      this.log('intensity', light?.intensity, light !== null && this.entity.removeComponent(light));
    }
    if (this.frames === 5) {
      this.log('light gone', this.entity.getComponent('light') === null);
      this.spark = this.world.spawn({ name: 'Spark', position: { x: 0, y: 2, z: 0 } });
      this.placed = this.world.instantiate(this.crate, { position: { x: 4, y: 5, z: 0 } });
      this.log('spawned', this.spark?.name, this.placed !== null);
      this.world.entity(this.door)?.send('open', { from: this.entity.id });
    }
    if (this.frames === 10) {
      this.spark?.destroy();
      this.log('spark', this.spark?.alive, this.world.entity(this.spark?.id ?? '') === null);
    }
    if (this.frames === 119) this.transform.position.y = 0.5;
    if (this.frames === 120) this.log('placed', this.placed?.alive, this.where.y);
  }

  onMessage(message: Message): void {
    this.log('heard', message.name, this.frames);
  }
}
`;

const DOOR = `import { Behaviour, type Message } from '@three-studio/runtime';

export default class Door extends Behaviour {
  onMessage(message: Message): void {
    this.log('door heard', message.name);
    const payload = message.payload;
    if (typeof payload === 'object' && payload !== null && 'from' in payload && typeof payload.from === 'string') {
      this.world.entity(payload.from)?.send('opened');
    }
  }
}
`;

/** The editor window's runtime registries, as its root activates them. */
function runtimeRegistries() {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  activateRuntime(registries);
  return registries;
}

describe('a script on the façade', () => {
  it('compiles against its typings, bundles, and runs as the façade promises', { timeout: 60_000 }, async () => {
    const registries = runtimeRegistries();
    const { refused, classes, idOf } = await authoredScripts(registries, { 'Facade.ts': FACADE, 'Door.ts': DOOR });
    expect(refused).toBe('');

    const CRATE = fixedId('asset', 'crate');
    const crate = createMeshEntity('box');
    const prefab = { ...createPrefabDoc('Crate', [crate.entity], crate.entity.id), id: CRATE };
    setComponentsOf(prefab, crate.entity.id, crate.components);

    const door = createLightEntity('point');
    door.entity.name = 'Door';
    door.components.push({ ...scriptType.create(), assetId: idOf('Door') });
    const hero = createMeshEntity('box');
    hero.entity.name = 'Hero';
    hero.entity.transform.position = [0, 3, 0];
    hero.components.push({ ...scriptType.create(), assetId: idOf('Facade'), props: { crate: CRATE, door: door.entity.id } });

    const { logged, warnings } = await playedLog(registries, {
      templates: [door, hero],
      scripts: classes,
      libraries: new Map([held(prefabKind, new Map([[CRATE, prefab]]))]),
    });

    expect(logged).toEqual([
      '[Hero] start Hero true',
      '[Hero] mesh box',
      '[Hero] added light',
      '[Hero] set true',
      '[Hero] intensity 3 true',
      '[Hero] light gone true',
      '[Hero] spawned Spark true',
      '[Door] door heard open',
      // Sent in frame 5, heard by the door at the start of 6, its reply at the
      // start of 7 — before the seventh `onUpdate` counts it.
      '[Hero] heard opened 6',
      '[Hero] spark false true',
      '[Hero] placed true 0.5',
    ]);
    expect(warnings).toEqual([]);
  });
});
