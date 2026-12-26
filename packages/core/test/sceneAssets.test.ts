import {
  SCENE_FORMAT_VERSION,
  assertDefined,
  collectSceneAssets,
  componentTypesIn,
  createEmptyScene,
  modelType,
  scriptType,
  decodeScene,
  fixedId,
  setComponentsOf,
  serializeScene,
  unknownComponentTypes,
  createEntity,
  createPrefabInstance,
  createMaterial,
  createMeshEntity,
  findComponent,
  sceneName,
  type AssetId,
  type EntityTemplate,
  type SceneDoc,
  unwrap,
  materialKind,
  prefabKind,
} from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import * as samples from '../../../test/samples/core';
import { held, prefabWith } from './fixtures';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samples.activate(registries);

/*
 * What a loading bar counts. The document is a few kilobytes of JSON and the
 * wait is entirely its assets, so this list is the difference between a bar
 * that means something and one that jumps from nothing to done.
 */

const MAT = fixedId('asset', 'mat-1');
const MODEL = fixedId('asset', 'model-1');
const TEX_INLINE = fixedId('asset', 'tex-inline');
const TEX_SHARED = fixedId('asset', 'tex-shared');
const MODEL_LAMP = fixedId('asset', 'model-lamp');
const PREFAB_LAMP = fixedId('asset', 'prefab-lamp');
const PREFAB_ROOM = fixedId('asset', 'prefab-room');
const PREFAB_LOOP = fixedId('asset', 'prefab-loop');
const TEX_SKY = fixedId('asset', 'tex-sky');
const TEX_IBL = fixedId('asset', 'tex-ibl');
const SCRIPT_DOOR = fixedId('asset', 'script-door');
const TEX_DOOR = fixedId('asset', 'tex-door');
const MAT_DOOR = fixedId('asset', 'mat-door');
const TEX_WOOD = fixedId('asset', 'tex-wood');

function sceneWith(templates: EntityTemplate[]): SceneDoc {
  const scene: SceneDoc = {
    version: SCENE_FORMAT_VERSION,
    id: fixedId('scene', 'scene'),
    name: 'Main',
    entities: new Map(templates.map(({ entity }) => [entity.id, entity])),
    components: new Map(),
    unknownComponents: new Map(),
    rootOrder: templates.map(({ entity }) => entity.id),
    // From the factory, not by hand: the environment is not what any of these
    // exercise, and a literal here needs an edit every time it gains a field.
    environment: createEmptyScene().environment,
  };
  for (const template of templates) {
    setComponentsOf(scene, template.entity.id, template.components);
  }
  return scene;
}

describe('what a scene needs before it can be shown', () => {
  it('collects models, textures and a linked material’s own maps', () => {
    const mesh = createMeshEntity('box');
    const model = createEntity('Tree', [{ ...modelType.create(), assetId: MODEL }]);
    const scene = sceneWith([mesh, model]);
    const component = assertDefined(findComponent(scene, mesh.entity.id, 'mesh'), 'the box mesh');
    component.material.colorMap = TEX_INLINE;
    component.materialId = MAT;

    const ids = collectSceneAssets(
      registries,
      scene,
      new Map([held(materialKind, new Map([[MAT, { ...createMaterial(), normalMap: TEX_SHARED }]]))]),
    );

    // The shared material's normal map is named by nothing in the scene; miss
    // it and the level pops in a frame late, textureless.
    expect(ids.sort()).toEqual([MAT, MODEL, TEX_INLINE, TEX_SHARED].sort());
  });

  it('follows a prefab into its contents, and through a nested one', () => {
    const inner = createEntity('Lamp', [{ ...modelType.create(), assetId: MODEL_LAMP }]);
    const lamp = prefabWith('Lamp', [inner], inner.entity.id);

    const roomRoot = createEntity('Room', [
      createPrefabInstance(PREFAB_LAMP),
    ]);
    const room = prefabWith('Room', [roomRoot], roomRoot.entity.id);

    const host = createEntity('Room', [
      createPrefabInstance(PREFAB_ROOM),
    ]);

    const ids = collectSceneAssets(
      registries,
      sceneWith([host]),
      new Map([
        held(
          prefabKind,
          new Map([
            [PREFAB_LAMP, lamp],
            [PREFAB_ROOM, room],
          ]),
        ),
      ]),
    );

    // One id in the scene, a model two prefabs down: the instance is what the
    // author placed, and the wait is the lamp.
    expect(ids).toContain(MODEL_LAMP);
  });

  it('collects the sky and the light it casts, which belong to no entity', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    scene.environment.backgroundMode = 'texture';
    scene.environment.backgroundTexture = TEX_SKY;
    scene.environment.environmentTexture = TEX_IBL;

    const ids = collectSceneAssets(registries, scene, new Map());

    // The walk this used to be went over the component tables only, and the
    // environment is a property of the scene. So the heaviest file in the
    // project — an equirectangular HDR is megabytes where a prop is kilobytes —
    // was the one asset the exporter did not ship and the loading bar did not
    // count, and the build came up with no sky and every surface unlit.
    expect(ids).toContain(TEX_SKY);
    expect(ids).toContain(TEX_IBL);
  });

  it('leaves out a background texture the scene is not showing', () => {
    const scene = sceneWith([createMeshEntity('box')]);
    // `background` keeps its texture when the mode goes back to colour, so that
    // switching back does not lose the choice. It still has to ship: switching
    // the mode in a built game is a supported thing to do, and an id that
    // resolves to nothing is the failure this whole test file is about.
    scene.environment.backgroundMode = 'color';
    scene.environment.backgroundTexture = TEX_SKY;

    expect(collectSceneAssets(registries, scene, new Map())).toContain(TEX_SKY);
  });

  it('follows a prefab that contains itself once', () => {
    const root = createEntity('Loop', [
      createPrefabInstance(PREFAB_LOOP),
    ]);
    const loop = prefabWith('Loop', [root], root.entity.id);

    // Once: placed by the scene and by itself, its contents are read one time.
    let read = 0;
    const [kind, { format, documents }] = held(prefabKind, new Map([[PREFAB_LOOP, loop]]));
    const counting = {
      ...format,
      *components(prefab: unknown) {
        read += 1;
        yield* format.components?.(prefab) ?? [];
      },
    };

    expect(collectSceneAssets(registries, sceneWith([root]), new Map([[kind, { format: counting, documents }]]))).toEqual([PREFAB_LOOP]);
    expect(read).toBe(1);
  });

  it('follows a document of a kind the kernel does not define, itself in a prefab, to the file it names', () => {
    const TUNING = fixedId('asset', 'tuning');
    const SIGNAL = fixedId('asset', 'signal');
    const relay = createEntity('Relay', [{ ...samples.relayType.create(), tuningId: TUNING }]);
    const mast = prefabWith('Mast', [relay], relay.entity.id);
    const libraries = new Map([
      held(prefabKind, new Map([[PREFAB_LAMP, mast]])),
      held(samples.tuningKind, new Map([[TUNING, samples.tuningOf(SIGNAL)]])),
    ]);

    // Nothing but the document names the signal: missed, it ships in no build.
    expect(collectSceneAssets(registries, sceneWith([createEntity('Mast', [createPrefabInstance(PREFAB_LAMP)])]), libraries)).toEqual([
      PREFAB_LAMP,
      TUNING,
      SIGNAL,
    ]);
  });
});

describe('what a script was handed in the inspector', () => {
  // A script declares its properties in code the main process never runs, so
  // a string there may be an asset, an entity or a sentence. It counts where a
  // project asset answers to it — and it used to count nowhere, so the texture
  // a script was given shipped in no build that did not ship everything.
  const scripted = (props: Record<string, string | number>) =>
    sceneWith([
      createEntity('Door', [
        { ...scriptType.create(), assetId: SCRIPT_DOOR, props },
      ]),
    ]);

  it('counts a property that names a project asset, and leaves a sentence alone', () => {
    const scene = scripted({ texture: 'tex-door', greeting: 'Hello', speed: 3 });
    const known: ReadonlySet<AssetId> = new Set([SCRIPT_DOOR, TEX_DOOR]);

    expect(collectSceneAssets(registries, scene, new Map(), known).sort()).toEqual([SCRIPT_DOOR, TEX_DOOR]);
    // Without the project's ids nothing tells the two strings apart, so only
    // the slots that say they hold an asset are read — as a loading bar asks.
    expect(collectSceneAssets(registries, scene, new Map())).toEqual([SCRIPT_DOOR]);
  });

  it('follows a material a script was handed to the maps it uses', () => {
    const scene = scripted({ skin: 'mat-door' });
    const known: ReadonlySet<AssetId> = new Set([SCRIPT_DOOR, MAT_DOOR, TEX_WOOD]);
    const materials = new Map([[MAT_DOOR, { ...createMaterial(), colorMap: TEX_WOOD }]]);

    expect(collectSceneAssets(registries, scene, new Map([held(materialKind, materials)]), known).sort()).toEqual([
      MAT_DOOR,
      SCRIPT_DOOR,
      TEX_WOOD,
    ]);
  });
});

describe('the component types a scene may come to hold', () => {
  const beacon = createEntity('Beacon', [samples.beaconType.create()]);
  const lamp = prefabWith('Lamp', [beacon], beacon.entity.id);
  const libraries = new Map([held(prefabKind, new Map([[PREFAB_LAMP, lamp]]))]);
  const known: ReadonlySet<AssetId> = new Set([PREFAB_LAMP]);
  const spawner = (named: string) =>
    sceneWith([createEntity('Spawner', [{ ...scriptType.create(), assetId: SCRIPT_DOOR, props: { named } }])]);

  it('are its own, and those of a prefab a script’s property names', () => {
    const own = componentTypesIn(registries, sceneWith([beacon]), libraries, known);
    const placed = componentTypesIn(registries, spawner(PREFAB_LAMP), libraries, known);

    expect([...own]).toEqual(['sample.beacon']);
    expect([...placed].sort()).toEqual(['sample.beacon', 'script']);
  });

  it('leave out a prefab nothing names', () => {
    expect([...componentTypesIn(registries, spawner('Hello'), libraries, known)]).toEqual(['script']);
  });
});

describe('component types this editor does not know', () => {
  it('names them, so an export can say what it could not follow', () => {
    const scene = sceneWith([createEntity('Lamp', [])]);
    // A type no module here defines has no place in a document: it is the file's
    // own table, kept as found, so the scene is read from a file that has one.
    const file = JSON.parse(serializeScene(registries, scene));
    const lamp = assertDefined(Object.keys(file.entities)[0], 'the lamp');
    file.components['plugin.flicker'] = {
      [lamp]: { c1: { id: 'c1', type: 'plugin.flicker', sprite: 'tex-flame' } },
    };
    file.componentVersions['plugin.flicker'] = 1;

    expect(unknownComponentTypes(unwrap(decodeScene(registries, JSON.stringify(file)), 'Scene file'))).toEqual(['plugin.flicker']);
    expect(unknownComponentTypes(sceneWith([]))).toEqual([]);
  });
});

describe('naming a scene', () => {
  it('reduces a path to what a script says', () => {
    // Paths do not survive an export — a build files every scene under its own
    // id — so a script naming one would work in the editor and break in a
    // build. The name is what both ends agree on, through the manifest's alias
    // table.
    expect(sceneName('scenes/Level2.scene.json')).toBe('Level2');
    expect(sceneName('scene.json')).toBe('scene');
    expect(sceneName('Main')).toBe('Main');
  });
});
