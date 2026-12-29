import { reservedScriptNames, scriptTypings } from '@three-studio/scripting/runtime';
import { describe, expect, it } from 'vitest';
import { importable, refusedBy } from '../../scripting/test/typingsProbe';
import { gameRegistries } from './registries';

/*
 * What a project's scripts are told of `this.body`, `this.physics` and the
 * hooks of what touches them, compiled against what they are given.
 */

const registries = gameRegistries();
const typings = scriptTypings(registries);

/** The typings' module under a name of its own: physics' sources, compiled beside it, import the runtime under its real one. */
const PUBLISHED = typings.replace("declare module '@three-studio/runtime'", "declare module 'published'");
const SOURCES = {
  '@three-studio/runtime': 'packages/runtime/src',
  '@three-studio/physics': 'modules/physics/src',
  '@three-studio/render3d': 'modules/render3d/src',
};

const PROBE = `import type {
  StudioBody,
  StudioJoint,
  StudioPhysics,
  CharacterController as PublishedCharacter,
  CharacterSettings as PublishedSettings,
  Collision as PublishedCollision,
  QueryFilter as PublishedFilter,
  RaycastHit as PublishedHit,
} from 'published';
import type {
  BodyHandle,
  CharacterController,
  CharacterSettings,
  Collision,
  JointHandle,
  QueryFilter,
  RaycastHit,
} from ${importable('modules/physics/src/runtime/PhysicsApi')};
import type { ScriptPhysics } from ${importable('modules/physics/src/runtime/scriptMembers')};

declare const body: BodyHandle;
declare const physics: ScriptPhysics;
declare const character: CharacterController;
declare const settings: CharacterSettings;
declare const publishedSettings: PublishedSettings;

export const i: StudioBody = body;
export const j: StudioPhysics = physics;
export const k: PublishedCharacter = character;
// Both ways: what a script builds is what the runtime reads, field for field.
export const p: PublishedSettings = settings;
export const q: CharacterSettings = publishedSettings;

declare const collision: Collision;
declare const publishedCollision: PublishedCollision;

// What the runtime hands a hook is what the script reads; the other way but for
// the entity, which is one way, as \`Entity\` is.
export const r: PublishedCollision = collision;
export const s: Omit<Collision, 'other'> = publishedCollision;

declare const hit: RaycastHit;
declare const filter: QueryFilter;
declare const publishedFilter: PublishedFilter;

export const t: PublishedHit = hit;

declare const joint: JointHandle;

export const w: StudioJoint = joint;
// Both ways: the filter a script builds is the one the runtime reads.
export const u: PublishedFilter = filter;
export const v: QueryFilter = publishedFilter;
`;

/** A script written for the entity a hook and a query give, and one written when they gave its id. */
const TOUCHES = `import { Behaviour, type Collision, type Entity } from '@three-studio/runtime';

export default class Door extends Behaviour {
  key = '';

  override onCollisionEnter({ other }: Collision) {
    if (other.id === this.key) other.destroy();
    this.physics.body(other)?.applyImpulse({ x: 0, y: 1, z: 0 });
  }

  override onTriggerExit(other: Entity) {
    if (!other.alive) this.log(other.name);
    const hit = this.physics.raycast({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 50);
    if (hit?.entity.name === 'Door') hit.entity.send('open');
    for (const found of this.physics.overlapSphere({ x: 0, y: 1, z: 0 }, 2)) found.send('wake');
  }
}
`;
const TOUCHES_BY_ID = TOUCHES.replace('other.id === this.key', 'other === this.key').replace('(other: Entity)', '(other: string)');

describe('what a script is told of physics', () => {
  it('give a script the entity it touches and finds, and mark the line that took its id', { timeout: 60_000 }, async () => {
    const [now, before] = await Promise.all([TOUCHES, TOUCHES_BY_ID].map((script) => refusedBy(typings, script)));

    expect(now).toBe('');
    expect(before).toMatch(/probe\.ts\(7,9\): error TS2367/);
    expect(before).toMatch(/probe\.ts\(11,12\): error TS2416: Property 'onTriggerExit'/);
  });

  it('compiles against what it is given', { timeout: 60_000 }, async () => {
    expect(await refusedBy(PUBLISHED, PROBE, SOURCES)).toBe('');
  });

  it('are members and hooks of every script, whose names no property of a script may take', () => {
    const reserved = reservedScriptNames(registries.scriptMembers.values());
    expect(['body', 'physics', 'onCollisionEnter', 'onTriggerExit'].filter((name) => !reserved.has(name))).toEqual([]);
  });
});
