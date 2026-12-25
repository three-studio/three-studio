import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CACHE_DIR, activateCore, assertDefined } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, reservedScriptNames, scriptTypings } from '@three-studio/runtime';
import { describe, expect, it } from 'vitest';
import { writeScriptTypings } from '../../../packages/project/src/scripts/scripts';
import { importable, refusedBy } from './typingsProbe';

/*
 * The typings the editor writes into a project, compiled against the runtime
 * they claim to describe.
 *
 * Generated from the registries the editor window runs — the kernel's members,
 * then each contribution's, physics' and each module's — and written by the main
 * process. They are not the runtime's own declarations: a user's project
 * cannot resolve `three` or `@three-studio/core`, so `Object3D` is published
 * as `any` and three's vectors as the fields and the methods a script writes
 * them with. That makes them a second statement of the same API — and the only
 * reason the copy is acceptable is this test, which fails the moment the two
 * stop agreeing.
 *
 * What a module publishes of its own is its own tests' to hold, by the same
 * compiler (`typingsProbe.ts`).
 */

/** The editor window's runtime registries, the kernel's half of them: the typings are theirs. */
function runtimeRegistries() {
  const registries = createRuntimeRegistries();
  activateCore(registries);
  activateRuntime(registries);
  return registries;
}

const registries = runtimeRegistries();

/**
 * What the published types must accept.
 *
 * Assignability one way only — the real thing must satisfy what was published —
 * because the narrowing is deliberate and the reverse would fail on every bit
 * of it. `StudioInput` and `StudioBody` exist under no other name, so a probe
 * that somehow resolved the real `@three-studio/runtime` instead of the
 * generated module fails to compile rather than passing on nothing.
 */
const PROBE = `import type {
  Behaviour as Published,
  Entity as PublishedEntity,
  EntityTransform as PublishedTransform,
  ScriptWorld as PublishedWorld,
  Vec3 as PublishedVector,
  Euler as PublishedEuler,
  Quat as PublishedRotation,
  SceneApi as PublishedScenes,
  ScriptPropertyDef as PublishedProperty,
  StudioInput,
  StudioBody,
  StudioJoint,
  StudioPhysics,
  Vec3Like as PublishedVec,
  QuatLike as PublishedQuat,
  CharacterController as PublishedCharacter,
  CharacterSettings as PublishedSettings,
  Collision as PublishedCollision,
  QueryFilter as PublishedFilter,
  RaycastHit as PublishedHit,
  ComponentTypes as PublishedComponents,
  PlaceOptions as PublishedPlace,
  SpawnOptions as PublishedSpawn,
  Message as PublishedMessage,
} from '@three-studio/runtime';
import type { Behaviour } from ${importable('packages/runtime/src/scripting/ScriptApi')};
import type { Entity, EntityTransform, Message, PlaceOptions, ScriptWorld, SpawnOptions } from ${importable('packages/runtime/src/scripting/Entity')};
import type { SceneApi } from ${importable('packages/runtime/src/sceneApi')};
import type { Input } from ${importable('packages/runtime/src/input/Input')};
import type {
  BodyHandle,
  CharacterController,
  CharacterSettings,
  Collision,
  JointHandle,
  QuatLike,
  QueryFilter,
  RaycastHit,
  Vec3Like,
} from ${importable('packages/runtime/src/physics/PhysicsApi')};
import type { ScriptPhysics } from ${importable('packages/runtime/src/physics/scriptMembers')};
import type { FieldDef } from ${importable('packages/core/src/fields')};
import type { ComponentTypes } from ${importable('packages/core/src/index')};

// The public half of a type. A class carrying a protected member is assignable
// from nothing but a subclass, so the two \`Behaviour\`s cannot be compared
// whole; a mapped type is keyed on \`keyof\`, which leaves the protected
// helpers out. Those three are covered by name, by the kernel's record of its
// members in \`typings.ts\`.
type PublicPart<T> = { [K in keyof T]: T[K] };

declare const behaviour: Behaviour;
declare const entity: Entity;
declare const publishedEntity: PublishedEntity;
declare const transform: EntityTransform;
declare const world: ScriptWorld;
declare const scenes: SceneApi;
declare const input: Input;
declare const property: FieldDef;
declare const publishedScenes: PublishedScenes;

export const a: PublicPart<Published> = behaviour;
export const b: PublishedEntity = entity;
// Published at all, which the line above cannot see: by a type of the build, and
// what it gives is an entity the script goes on with.
export const b0: PublishedEntity | null = publishedEntity.find('script');
export const b1: PublishedTransform = transform;
export const b2: PublishedWorld = world;
// three's own, which the transform hands out: what is published of them is a
// part of each, the fields and what writes them in place.
export const b3: PublishedVector = transform.position;
export const b4: PublishedEuler = transform.rotation;
export const b5: PublishedRotation = transform.quaternion;
export const c: PublishedScenes = scenes;
// Both ways: what a script is told it may call — an additive load, an unload,
// the data between scenes — is what the game gives it.
export const c1: SceneApi = publishedScenes;
export const d: StudioInput = input;
export const f: PublishedProperty = property;

declare const body: BodyHandle;
declare const physics: ScriptPhysics;
declare const character: CharacterController;
declare const vec: Vec3Like;
declare const publishedVec: PublishedVec;
declare const quat: QuatLike;
declare const publishedQuat: PublishedQuat;
declare const settings: CharacterSettings;
declare const publishedSettings: PublishedSettings;

export const i: StudioBody = body;
export const j: StudioPhysics = physics;
export const k: PublishedCharacter = character;
// Both ways: what a script builds is what the runtime reads, field for field.
export const l: PublishedVec = vec;
export const m: Vec3Like = publishedVec;
export const n: PublishedQuat = quat;
export const o: QuatLike = publishedQuat;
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

declare const components: ComponentTypes;

// Every type the build defines is published, and each component as the
// runtime holds it is one a script may read: keyed on the kernel's own types,
// so a type left out fails here rather than vanishing from an author's editor.
export const x: { [K in keyof ComponentTypes]: PublishedComponents[K] } = components;

declare const place: PlaceOptions;
declare const spawn: SpawnOptions;

// One way, as \`Entity\` is: the published parent is a part of the runtime's
// handle, whose private fields no published type can have.
export const y1: PublishedPlace = place;
export const y2: PublishedSpawn = spawn;

declare const message: Message;
declare const publishedMessage: PublishedMessage;

// Both ways: what the runtime hands \`onMessage\` is what the script reads.
export const z1: PublishedMessage = message;
export const z2: Message = publishedMessage;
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

describe('the generated script typings', () => {
  it('give a script the entity it touches and finds, and mark the line that took its id', { timeout: 60_000 }, async () => {
    const [now, before] = await Promise.all([TOUCHES, TOUCHES_BY_ID].map((script) => refusedBy(scriptTypings(registries), script)));

    expect(now).toBe('');
    expect(before).toMatch(/probe\.ts\(7,9\): error TS2367/);
    expect(before).toMatch(/probe\.ts\(11,12\): error TS2416: Property 'onTriggerExit'/);
  });

  it('compiles against the runtime they describe', { timeout: 60_000 }, async () => {
    expect(await refusedBy(scriptTypings(registries), PROBE)).toBe('');
  });

  it('publishes every name the runtime reserves, and no other', async () => {
    // The names, checked as text, because the compiler above cannot see a
    // member that is *missing* from the published class — only one that is
    // there and wrong. This is the half that caught `scenes` and
    // `onSceneUnload`, which existed on `Behaviour` for two releases and were
    // published nowhere.
    const project = await mkdtemp(join(tmpdir(), 'studio-typings-'));
    await writeScriptTypings(project, scriptTypings(registries));
    const dts = await readFile(join(project, CACHE_DIR, 'studio-runtime.d.ts'), 'utf8');

    const reserved = reservedScriptNames(registries.scriptMembers.values());
    // The class body alone: the interfaces above it are indented the same, and
    // a `SceneLoadHandle` with a `cancel` is not a `Behaviour` with one.
    const body = dts.slice(dts.indexOf('export abstract class Behaviour {'));
    const published = new Set(
      [...body.matchAll(/^ {4}(?:(?:static|protected|readonly) )*(\w+)[?(:]/gm)].map((hit) =>
        assertDefined(hit[1], 'the name of a published member'),
      ),
    );

    // `cancelTimers` is the one the host owns: reserved so a property cannot
    // take the name, unpublished so a script cannot cancel its own timers.
    expect([...reserved].filter((name) => !published.has(name))).toEqual(['cancelTimers']);
    expect([...published].filter((name) => name !== 'properties' && !reserved.has(name))).toEqual([]);
    // Physics' among them, which the host names nowhere.
    expect(['body', 'physics', 'onCollisionEnter', 'onTriggerExit'].filter((name) => !published.has(name))).toEqual([]);
  });
});
