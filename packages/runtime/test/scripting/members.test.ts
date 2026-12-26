import { createEntity, fixedId, type ScriptMembersId } from '@three-studio/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ScriptMembersDefinition, ScriptSite } from '../../src/scripting/members';
import { Behaviour } from '../../src/scripting/ScriptApi';
import { builtInRegistries } from '../registries';
import { standInForTheBrowser, takeTheBrowserBack, withScript, worldRigOn } from '../worldRig';

/*
 * What a script is given besides what the host gives it comes from
 * contributions, a module's among them. Each installs into every script before
 * its `onAwake`, in the order it was registered, and what it holds of the script
 * is given back once the script is destroyed.
 */

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/** A contribution that gives a member named after its id, the script's entity's name, and writes what it does into `log`. */
function probe(id: ScriptMembersId, log: string[]): ScriptMembersDefinition {
  const name: string = id;
  return {
    id,
    members: { [name]: `    readonly ${name}: string;` },
    types: '',
    install(site: ScriptSite) {
      log.push(`${name} installed on ${site.entity.name}`);
      Object.assign(site.script, { [name]: site.entity.name });
      return { dispose: () => void log.push(`${name} given back by ${site.entity.name}`) };
    },
  };
}

describe('a contribution to scripts', () => {
  it('gives every script its members before `onAwake`', async () => {
    const log: string[] = [];
    const registries = builtInRegistries();
    registries.scriptMembers.register(probe(fixedId('scriptMembers', 'probe'), log));
    const seen: string[] = [];
    class Reads extends Behaviour {
      override onAwake() {
        seen.push(`${this.entity.name}: ${String(Reflect.get(this, 'probe'))}`);
      }
    }

    await worldRigOn(registries)([withScript(createEntity('Left'), Reads), withScript(createEntity('Right'), Reads)]);

    expect(seen).toEqual(['Left: Left', 'Right: Right']);
  });

  it('installs in the order it was registered', async () => {
    const log: string[] = [];
    const registries = builtInRegistries();
    registries.scriptMembers.register(probe(fixedId('scriptMembers', 'first'), log));
    registries.scriptMembers.register(probe(fixedId('scriptMembers', 'second'), log));

    await worldRigOn(registries)([withScript(createEntity('Holder'), class extends Behaviour {})]);

    expect(log).toEqual(['first installed on Holder', 'second installed on Holder']);
  });

  it('gives back what it installed once the script is destroyed, after its `onDestroy`', async () => {
    const log: string[] = [];
    const registries = builtInRegistries();
    registries.scriptMembers.register(probe(fixedId('scriptMembers', 'probe'), log));
    class Leaves extends Behaviour {
      override onDestroy() {
        log.push(`${this.entity.name} destroyed`);
      }
    }
    const holder = withScript(createEntity('Holder'), Leaves);
    const rig = await worldRigOn(registries)([holder]);
    log.length = 0;

    rig.world.destroy(holder.entity.id);
    rig.world.frame(rig.world.fixedStep);

    expect(log).toEqual(['Holder destroyed', 'probe given back by Holder']);
  });

  it('is refused under an id already registered', () => {
    const registries = builtInRegistries();
    registries.scriptMembers.register(probe(fixedId('scriptMembers', 'probe'), []));

    expect(() => registries.scriptMembers.register(probe(fixedId('scriptMembers', 'probe'), []))).toThrow(
      /already registered/,
    );
  });
});
