import {
  assertDefined,
  createEntity,
  createSceneId,
  createMaterial,
  createMeshEntity,
  fixedId,
  materialKind,
  noOverrides,
  prefabKind,
  type AssetKind,
  type DrawingId,
  type EntityDoc,
  type EntityTemplate,
  type SceneDoc,
} from '@three-studio/core';
import { BatchedMesh, Object3D } from 'three/webgpu';
import { describe, expect, it, onTestFinished } from 'vitest';
import { held, sceneWith } from '../../core/test/fixtures';
import { AssetCache } from '../src/assets/AssetCache';
import { NULL_ASSET_RESOLVER } from '../src/assets/AssetResolver';
import { defineDrawing, type DrawingDefinition } from '../src/drawings';
import type { RuntimeRegistries } from '../src/registries';
import { SceneBinder } from '../src/SceneBinder';
import type { SystemContext } from '../src/systems/ComponentSystem';
import { StudioTime } from '../src/time/StudioTime';
import { World, type EditWorldOptions } from '../src/world/World';
import { binderOptions } from './binders';
import { builtInRegistries } from './registries';

/*
 * What draws beside the component systems is told of a world, and names nothing
 * of it: made with each one, on the context its systems are handed, and told of
 * each thing once, in the order it declares.
 */

const STEP = 1 / 60;

/** Two drawings that write down what they are told, the second registered first. */
function telling(): { readonly registries: RuntimeRegistries; readonly told: string[]; readonly contexts: SystemContext[] } {
  const registries = builtInRegistries();
  const told: string[] = [];
  const contexts: SystemContext[] = [];
  const drawing = (id: DrawingId, name: string, order: number): DrawingDefinition =>
    defineDrawing({
      id,
      order,
      create: (ctx) => {
        contexts.push(ctx);
        const tell = (what: string): void => void told.push(`${name} ${what}`);
        return {
          beforeSync: (document: SceneDoc) => tell(`before ${document.name}`),
          afterSync: (document: SceneDoc) => tell(`after ${document.name}`),
          visibilityChanged: () => tell('visibility'),
          libraryChanged: (kind: AssetKind) => tell(`library ${kind}`),
          reloaded: (assetIds) => tell(`reloaded ${[...assetIds].join()}`),
          renderPrep: () => tell('prep'),
          dispose: () => tell('disposed'),
        };
      },
    });
  registries.drawings.register(drawing(fixedId('drawing', 'test.late'), 'late', 90));
  registries.drawings.register(drawing(fixedId('drawing', 'test.early'), 'early', 5));
  return { registries, told, contexts };
}

/** What `told` gained while `act` ran. */
function during(told: string[], act: () => void): readonly string[] {
  const from = told.length;
  act();
  return told.slice(from);
}

const named = (name: string, templates: readonly EntityTemplate[]): SceneDoc => ({ ...sceneWith(templates), id: createSceneId(), name });

/** An entity as an edit of these fields leaves it: its components are the same objects, which nothing reads again. */
const changed = (template: EntityTemplate, fields: Partial<EntityDoc>): EntityTemplate => ({
  ...template,
  entity: { ...template.entity, ...fields },
});

const optionsFor = (registries: RuntimeRegistries, document: SceneDoc): EditWorldOptions => ({
  time: new StudioTime(),
  document,
  registries,
  assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
  settings: noOverrides(),
});

async function playing(registries: RuntimeRegistries, document: SceneDoc): Promise<World> {
  const world = await World.play(optionsFor(registries, document));
  onTestFinished(() => world.dispose());
  return world;
}

describe('a drawing', () => {
  it('is told of an edit view in order, the lowest rank first, and of its end the last first', () => {
    const { registries, told, contexts } = telling();
    const crate = createMeshEntity('box');
    const shown = named('Level', [crate]);
    const world = World.edit(optionsFor(registries, shown));

    expect(told).toEqual(['early before Level', 'late before Level', 'early after Level', 'late after Level']);
    // One context, the systems' own.
    expect(new Set([...contexts, world.binder.context]).size).toBe(1);

    expect(during(told, () => world.prepareDraw())).toEqual(['early prep', 'late prep']);

    const hidden: SceneDoc = {
      ...shown,
      entities: new Map([[crate.entity.id, { ...crate.entity, visible: false }]]),
    };
    expect(during(told, () => world.binder.sync(hidden, new Set([crate.entity.id])))).toEqual([
      'early before Level',
      'late before Level',
      'early visibility',
      'late visibility',
      'early after Level',
      'late after Level',
    ]);

    expect(during(told, () => world.dispose())).toEqual(['late disposed', 'early disposed']);
  });

  it('hears of a visibility once, however many entities it changed for, and of no newcomer nor move', () => {
    const { registries, told } = telling();
    const shelf = createEntity('Shelf');
    const crates = [0, 1, 2].map(() => createMeshEntity('box'));
    const binder = new SceneBinder(binderOptions(registries));
    onTestFinished(() => binder.dispose());
    const changes = (templates: readonly EntityTemplate[]): number =>
      during(told, () => binder.sync(sceneWith(templates))).filter((line) => line === 'early visibility').length;
    /** The crates with these fields changed. */
    const crated = (fields: Partial<EntityDoc>): EntityTemplate[] => crates.map((crate) => changed(crate, fields));

    expect(changes([shelf, ...crates])).toBe(0);
    expect(changes([shelf, ...crated({ transform: { ...shelf.entity.transform, position: [4, 0, 0] } })])).toBe(0);
    expect(changes([shelf, ...crated({ visible: false })])).toBe(1);
    expect(changes([shelf, ...crates])).toBe(1);
    const children = crates.map(({ entity }) => entity.id);
    expect(changes([changed(shelf, { children }), ...crated({ parent: shelf.entity.id })])).toBe(1);
    expect(changes([shelf])).toBe(1);
  });

  it('hears of the libraries whose documents changed, and reads them as they are now', () => {
    const { registries, told, contexts } = telling();
    const STONE = fixedId('asset', 'stone');
    const stones = held(materialKind, new Map([[STONE, createMaterial('#777777')]]));
    const binder = new SceneBinder(binderOptions(registries, { libraries: new Map([stones]) }));
    onTestFinished(() => binder.dispose());

    expect(during(told, () => binder.setLibraries(new Map([stones, held(prefabKind, new Map())])))).toEqual([
      'early library prefab',
      'late library prefab',
    ]);
    const painted = new Map([held(materialKind, new Map([[STONE, createMaterial('#ff0000')]]))]);
    expect(during(told, () => binder.setLibraries(painted))).toEqual([
      'early library material',
      'late library material',
      'early library prefab',
      'late library prefab',
    ]);
    expect(contexts[0]?.libraries).toBe(painted);
    expect(during(told, () => binder.setLibraries(painted))).toEqual([]);
  });

  it('hears of the assets loaded again', () => {
    const { registries, told } = telling();
    const binder = new SceneBinder(binderOptions(registries));
    onTestFinished(() => binder.dispose());

    expect(during(told, () => binder.remountNaming(new Set([fixedId('asset', 'brick')])))).toEqual([
      'early reloaded brick',
      'late reloaded brick',
    ]);
  });

  it('hears of a scene that builds hidden before each of its entities, and of nothing else until it starts', async () => {
    const { registries, told } = telling();
    const world = await playing(registries, named('Level', []));
    told.length = 0;

    const scene = world.loadScene(named('Hall', [createMeshEntity('box'), createMeshEntity('box')]));
    await scene.ready;
    expect(told).toEqual(['early before Hall', 'late before Hall']);

    // Shown, then in the world's document like the rest of it.
    expect(during(told, () => world.startScene(scene))).toEqual([
      'early visibility',
      'late visibility',
      'early before World',
      'late before World',
      'early after World',
      'late after World',
    ]);
    expect(during(told, () => world.frame(STEP))).toEqual([]);
  });

  it('for the edit view alone is made there, and never in Play', async () => {
    const registries = builtInRegistries();
    const made: DrawingId[] = [];
    const drawing = (id: DrawingId, where: Pick<DrawingDefinition, 'only'> = {}): DrawingDefinition =>
      defineDrawing({
        id,
        order: 50,
        ...where,
        create: () => {
          made.push(id);
          return { dispose: () => {} };
        },
      });
    registries.drawings.register(drawing(fixedId('drawing', 'test.grid'), { only: 'edit' }));
    registries.drawings.register(drawing(fixedId('drawing', 'test.rain')));

    const edited = World.edit(optionsFor(registries, sceneWith([])));
    onTestFinished(() => edited.dispose());
    expect(made).toEqual(['test.grid', 'test.rain']);

    made.length = 0;
    await playing(registries, sceneWith([]));
    expect(made).toEqual(['test.rain']);
  });

  it('answers for what it drew where a ray hit, and the object hit stands otherwise', () => {
    const registries = builtInRegistries();
    const flock = new Object3D();
    const bird = new Object3D();
    registries.drawings.register(
      defineDrawing({
        id: fixedId('drawing', 'test.birds'),
        order: 50,
        create: () => ({ objectAt: ({ object }) => (object === flock ? bird : undefined), dispose: () => {} }),
      }),
    );
    const binder = new SceneBinder(binderOptions(registries));
    onTestFinished(() => binder.dispose());
    const hit = (object: Object3D) => ({ object, distance: 1, point: object.position });

    expect(binder.objectAt(hit(flock))).toBe(bird);
    expect(binder.objectAt(hit(bird))).toBe(bird);
  });
});

/*
 * A batch draws its members itself, wherever each hangs: one moved under an
 * entity that is hidden went on being drawn, since only what the document showed
 * or hid had the groups read again.
 */
describe('a batch', () => {
  it('stops drawing a mesh moved under a hidden entity, and draws it again once out', () => {
    const attic = changed(createEntity('Attic'), { visible: false });
    const [stored, ...rest] = [createMeshEntity('box'), ...[0, 1, 2, 3].map(() => createMeshEntity('box'))];
    const binder = new SceneBinder(binderOptions(builtInRegistries()));
    onTestFinished(() => binder.dispose());
    const drawnBy = (document: SceneDoc): number => {
      binder.sync(document);
      binder.root.updateMatrixWorld();
      binder.prepareDraw();
      const [batch] = binder.root.children.filter((child) => child instanceof BatchedMesh);
      return assertDefined(batch, 'the batch').instanceCount;
    };

    expect(drawnBy(sceneWith([attic, stored, ...rest]))).toBe(5);

    const { id } = attic.entity;
    expect(drawnBy(sceneWith([changed(attic, { children: [stored.entity.id] }), changed(stored, { parent: id }), ...rest]))).toBe(4);

    expect(drawnBy(sceneWith([attic, stored, ...rest]))).toBe(5);
  });
});
