import {
  assertDefined,
  componentsToAdd,
  createEmptyScene,
  createPrefabDoc,
  fixedId,
  noOverrides,
  setComponentsOf,
  unwrap,
  type AssetId,
  type AssetKind,
  type ComponentDoc,
  type ComponentTypeId,
  type CoreRegistries,
  type Setting,
  type SettingsValues,
  type EntityId,
  type EntityTemplate,
  type HeldDocuments,
  type LibraryKind,
  type PrefabDoc,
  type SceneDoc,
} from '@three-studio/core';
import { expect } from 'vitest';

/*
 * Helpers shared by the tests of every package.
 *
 * Three files had their own copy of `sceneWith` and the copies had already
 * drifted: one of them put every entity in `rootOrder`, which is only true of a
 * flat scene. A fixture that disagrees with itself is worse than no fixture,
 * because the test that reads the wrong copy still passes.
 */

/**
 * A throwaway scene holding exactly these entities.
 *
 * Parents are read from the entities themselves, so callers set `parent` and
 * `children` and the roots follow. Everything the caller does not care about —
 * the environment block above all — comes from the factory rather than a
 * literal, which is what keeps these tests out of the way of a new field.
 */
export function sceneWith(templates: readonly EntityTemplate[]): SceneDoc {
  const entities = templates.map((template) => template.entity);
  const scene: SceneDoc = {
    ...createEmptyScene(),
    // Fixed rather than generated: a test that prints a scene should print the
    // same thing twice.
    id: fixedId('scene', 'scene'),
    entities: new Map(entities.map((entity) => [entity.id, entity])),
    rootOrder: entities.filter((entity) => entity.parent === null).map((entity) => entity.id),
  };
  // The components go with them: they are stored beside the entity table now,
  // and a fixture that dropped them would test a scene of empty entities.
  for (const template of templates) {
    setComponentsOf(scene, template.entity.id, template.components);
  }
  return scene;
}

/**
 * A prefab holding exactly these entities, components included.
 *
 * `createPrefabDoc` takes what the entities carry ready-made, because in
 * production it is lifted from a scene that already has it. A test builds its
 * entities from the factories, so it needs the same assembly `sceneWith` does.
 */
export function prefabWith(
  name: string,
  templates: readonly EntityTemplate[],
  root: EntityId,
): PrefabDoc {
  const prefab = createPrefabDoc(
    name,
    templates.map((template) => template.entity),
    root,
  );
  for (const template of templates) {
    setComponentsOf(prefab, template.entity.id, template.components);
  }
  return prefab;
}

/** Vector comparison that tolerates the last bits: matrix maths never lands exactly. */
export const close = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 5));
};

/**
 * `parent` with `children` hung under it, linked as a document links them: each
 * child's `parent`, and the parent's `children`. A child's transform is then
 * local to its parent. Returns the parent.
 */
export function nest(parent: EntityTemplate, ...children: readonly EntityTemplate[]): EntityTemplate {
  for (const child of children) {
    child.entity.parent = parent.entity.id;
    parent.entity.children.push(child.entity.id);
  }
  return parent;
}

/** What adding `type` to `template` puts on it, the scene being `scene`, in the order it is put; `null` when refused. */
export function adding(
  registries: CoreRegistries,
  type: ComponentTypeId,
  template: EntityTemplate,
  scene: SceneDoc = sceneWith([template]),
): readonly ComponentDoc[] | null {
  return componentsToAdd(registries, { scene, entityId: template.entity.id, type, held: template.components });
}

/** The types of what `adding` answers. */
export function typesAdding(...args: Parameters<typeof adding>): readonly ComponentTypeId[] | null {
  return adding(...args)?.map((component) => component.type) ?? null;
}

/** The one component of `type` among `components`. */
export function one(components: readonly ComponentDoc[] | null, type: ComponentTypeId): ComponentDoc | undefined {
  return components?.find((component) => component.type === type);
}

/**
 * Every setting at its default but these, each decoded by its setting: what a
 * test's world is built with when it cares about one value. A value its setting
 * refuses throws, naming it.
 */
export function settingsWith(...overrides: readonly (readonly [Setting<unknown>, unknown])[]): SettingsValues {
  return overrides.reduce((values, [setting, value]) => unwrap(values.set(setting, value), setting.id), noOverrides());
}

/** One kind's documents as a table of libraries holds them: `new Map([held(materialKind, stones)])`. */
export function held<D>(kind: LibraryKind<D>, documents: ReadonlyMap<AssetId, D>): readonly [AssetKind, HeldDocuments] {
  return [kind.id, { format: assertDefined(kind.library, `the "${kind.id}" kind's library`), documents }];
}
