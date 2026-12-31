import { cp } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  CACHE_DIR,
  activateCore,
  assertDefined,
  assetKindInfo,
  componentsOf,
  componentsToAdd,
  createAssetId,
  createEmptyScene,
  createEntity,
  createPrefabInstance,
  decodeLibraries,
  decodeScene,
  documentsOf,
  expandPrefabs,
  insertEntity,
  isRecord,
  noOverrides,
  planFields,
  prefabFromEntities,
  prefabKind,
  readDocument,
  renderingExposure,
  serializeScene,
  setComponentsOf,
  textureKind,
  unwrap,
  writeDocument,
  type AssetId,
  type ComponentDoc,
  type ComponentId,
  type SchemaField,
} from '@three-studio/core';
import { activateBackend, createBackendRegistries, openProject, type BackendRegistries, type Project } from '@three-studio/project';
import {
  AssetCache,
  EntityObject,
  Game,
  NULL_ASSET_RESOLVER,
  RenderHost,
  StudioTime,
  activateRuntime,
  createRuntimeRegistries,
} from '@three-studio/runtime';
import sharp from 'sharp';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { run } from '../apps/cli/src/run';
import { rendererInNode } from '../packages/runtime/test/render/rendererInNode';
import { everythingMeasured } from './bench/measured';
import { commandLine, contentsOf, write } from './samples/commandLine';

/*
 * The kernel with no module, over a project made with all of them.
 *
 * A game that ships without a module and an editor that has not got one read
 * files in which that module wrote. What it wrote is of types nobody there
 * defines, and stays as it was found: a scene saved without the module loses
 * nothing of it, and putting the module back finds what the author made. The
 * project is made from the modules on disk, so that one more is held to this
 * with no line written for it, and none is named here.
 */

const modules = (await everythingMeasured()).flatMap(({ parts }) => (parts === undefined ? [] : [parts]));

/** What a project is opened with: the kernel's parts, and these modules'. */
function registriesWith(added: typeof modules): BackendRegistries {
  const registries = createBackendRegistries();
  activateCore(registries);
  for (const parts of added) parts.get('core')?.(registries);
  activateBackend(registries);
  for (const parts of added) parts.get('backend')?.(registries);
  return registries;
}

const everything = registriesWith(modules);
const kernel = registriesWith([]);

/** The types the modules define, which the kernel alone has no word of. */
const types = everything.components.values().filter(({ id }) => kernel.components.get(id) === undefined);

/**
 * A project with an asset of each kind, a prefab with an entity of each type,
 * its slots filled with them, and a scene that holds the same, beside an
 * instance of the prefab that changes a field of each. Every setting of a
 * project is changed, but for those that name a scene.
 */
async function projectOfEverything(): Promise<Project> {
  const { project, at, idOf } = await commandLine(everything);

  const assets = new Map<string, AssetId>();
  for (const kind of everything.assetKinds.values()) {
    if (kind.id === prefabKind.id) continue;
    if (kind.library?.values === undefined) {
      const { directory, extensions } = assertDefined(assetKindInfo(everything).get(kind.id), `an importer of the kind ${kind.id}`);
      const path = `assets/${directory}/${kind.id}.${extensions[0]}`;
      const image = kind.id === textureKind.id && sharp({ create: { width: 8, height: 8, channels: 3, background: '#a52' } });
      const contents = image ? await image.png().toBuffer() : `// ${kind.label}`;
      await project.writeAssets(() => write(at(path), contents));
      assets.set(kind.id, await idOf(path));
    } else {
      const assetId = createAssetId();
      const { defaults } = planFields(kind.library.values);
      await project.createDocument(kind.id, kind.label, writeDocument(everything, kind, defaults), assetId);
      assets.set(kind.id, assetId);
    }
  }
  /** The component, an asset of its kind in each of its slots. */
  const filled = (component: ComponentDoc): ComponentDoc => {
    const definition = assertDefined(everything.components.get(component.type), `the type ${component.type}`);
    const slots: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(definition.schema)) if (field.type === 'asset') slots[key] = assets.get(field.kind);
    return unwrap(definition.decode({ ...component, ...slots }, []), component.type);
  };

  const scene = createEmptyScene();
  const group = createEntity('Everything');
  insertEntity(scene, group);
  for (const { id, label } of types) {
    const template = createEntity(label);
    const entityId = template.entity.id;
    insertEntity(scene, template, group.entity.id);
    const added = componentsToAdd(everything, { scene, entityId, type: id, held: [] });
    setComponentsOf(scene, entityId, assertDefined(added, `what comes with ${id}`).map(filled));
  }
  const prefab = prefabFromEntities('Everything', scene, group.entity.id);
  await project.createDocument(prefabKind.id, prefab.name, writeDocument(everything, prefabKind, prefab), prefab.id);

  const instance = createPrefabInstance(prefab.id);
  for (const entityId of prefab.entities.keys()) {
    const components: Record<ComponentId, Record<string, unknown>> = {};
    for (const { id, type, ...fields } of componentsOf(everything, prefab, entityId)) {
      components[id] = Object.fromEntries(Object.entries(fields).slice(0, 1));
    }
    instance.overrides[entityId] = { name: 'Changed', components };
  }
  insertEntity(scene, createEntity('Placed', [instance]));
  await project.createScene('Everything', serializeScene(everything, scene));

  const changes = projectSettings(everything).map((setting) => [setting.id, changed(setting.field, setting.default)] as const);
  await project.setSettings(Object.fromEntries(changes));
  return project;
}

const projectSettings = (registries: BackendRegistries) => registries.settings.values().filter(({ scope }) => scope === 'project');

/** Another value than its default for a field, as its type has them, an item's id kept; the default for a type with no other to give. */
function changed(field: SchemaField, value: unknown): unknown {
  switch (field.type) {
    case 'boolean':
      return value !== true;
    case 'number':
      return field.max === undefined || field.max === value ? (field.min ?? 0) : field.max;
    case 'string':
      return 'Everything';
    case 'enum':
      return (field.options.find((option) => option.value !== value) ?? field.options[0])?.value;
    case 'vec3':
      return [1, 2, 3];
    case 'list':
      return Array.isArray(value) ? value.map((item: unknown) => changed(field.item, item)) : value;
    case 'object': {
      if (!isRecord(value)) return value;
      const fields = Object.entries(field.fields).map(([key, inner]) => [key, key === 'id' ? value[key] : changed(inner, value[key])]);
      return Object.fromEntries(fields);
    }
    default:
      return value;
  }
}

/** The files of a project, by path, but for those of `.studio/`, which git keeps nothing of. */
async function filesOf({ path }: Project): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await contentsOf(path)).filter(([file]) => !file.startsWith(CACHE_DIR)));
}

/** The types a file of the project says it holds, and the kernel does not define. */
function unknownIn(contents: string): string[] {
  const file: unknown = JSON.parse(contents);
  const versions = isRecord(file) && isRecord(file['componentVersions']) ? file['componentVersions'] : {};
  return Object.keys(versions).filter((type) => types.some(({ id }) => id === type)).sort();
}

describe('a project made with every module, in the hands of the kernel alone', () => {
  let made: Project;
  let project: Project;
  beforeAll(async () => {
    made = await projectOfEverything();
    const checkout = join(made.path, '..', 'checkout');
    await cp(made.path, checkout, { recursive: true, filter: (path) => basename(path) !== CACHE_DIR });
    project = await openProject({ registries: kernel, onAssetsChanged: () => undefined }, checkout);
  });

  it('keeps every file as it was, each scene, prefab and setting read and written again', async () => {
    const { scenes } = await project.rescan();
    const { manifest, documents } = await project.listAssets();
    for (const { path } of scenes) {
      const scene = unwrap(decodeScene(kernel, await project.readScene(path)), path);
      await project.saveScene(path, serializeScene(kernel, scene));
    }
    for (const { id, path } of manifest.assets.filter(({ kind }) => kind === prefabKind.id)) {
      const text = assertDefined(documents[prefabKind.id]?.[id], `the text of ${path}`);
      const prefab = unwrap(readDocument(kernel, prefabKind, text, id), path);
      await project.saveDocument(prefabKind.id, path, writeDocument(kernel, prefabKind, prefab));
    }
    const { settings } = (await project.load(null)).project;
    for (const exposure of [2, settings[renderingExposure.id]]) await project.setSettings({ [renderingExposure.id]: exposure });

    // Each setting of a module's was written, and so is held to what follows.
    const theirs = projectSettings(everything).filter(({ id }) => kernel.settings.get(id) === undefined);
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.filter(({ id }) => settings[id] === undefined)).toEqual([]);
    expect(manifest.refused).toEqual([]);
    expect(await filesOf(project)).toEqual(await filesOf(made));
  });

  it('is found whole by a check, which names each type it does not know once per file that holds it', async () => {
    const holders = Object.entries(await filesOf(made)).filter(([file]) => /\.(scene|prefab)\.json$/.test(file));
    const printed: string[] = [];
    const print = (text: string): void => void printed.push(text);

    expect(await run(['check', project.path], { registries: kernel, builder: null, print, say: print })).toBe(0);
    const wanted = holders.map(([file, contents]) => `${file} uses ${unknownIn(contents).join(', ')}`).sort();
    const words = 'which this version does not know: nothing of it is checked.';
    expect(printed.slice(0, -1).sort()).toEqual(wanted.map((said) => `Warning: ${said}, ${words}`));
    expect(printed.at(-1)).toMatch(new RegExp(`: no error, ${holders.length} warnings\\.$`));
    // The scene and the prefab hold every type there is: one left out of them would be held to nothing.
    expect(holders.filter(([, contents]) => unknownIn(contents).length === types.length)).toHaveLength(2);
  });

  it('is a game of empty entities, which runs, is drawn, and says each type it goes without once', async () => {
    const registries = createRuntimeRegistries();
    activateCore(registries);
    activateRuntime(registries);
    const { scenes } = await project.rescan();
    const { path } = assertDefined(scenes.find(({ name }) => name === 'Everything'), 'the scene');
    const document = unwrap(decodeScene(registries, await project.readScene(path)), path);
    const texts = Object.entries((await project.listAssets()).documents[prefabKind.id] ?? {});
    const values = { [prefabKind.id]: Object.fromEntries(texts.map(([id, text]) => [id, JSON.parse(text)])) };
    const libraries = unwrap(decodeLibraries(registries, values), 'the prefabs');
    const errors = vi.spyOn(console, 'error');
    onTestFinished(() => errors.mockRestore());

    const game = new Game({
      time: new StudioTime(),
      source: { read: () => Promise.reject(new Error('This game has one scene.')) },
      registries,
      libraries,
      assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
      settings: noOverrides(),
    });
    onTestFinished(() => game.dispose());
    await game.start(path, document);
    for (let frame = 0; frame < 3; frame += 1) game.update(1 / 60);
    const world = assertDefined(game.world, 'the world of the game');
    const renderer = rendererInNode();
    const render = vi.spyOn(renderer, 'render').mockImplementation(() => undefined);
    new RenderHost({ renderer }).drawWorld(world);

    expect(render).toHaveBeenCalledOnce();
    expect(errors).not.toHaveBeenCalled();
    expect(world.warnings.filter((warning) => warning.includes('nothing here knows')).sort()).toEqual(
      types.map(({ id }) => `"${id}" is a component type nothing here knows: what holds one goes without it.`).sort(),
    );
    const { entities } = expandPrefabs(registries, document, documentsOf(libraries, prefabKind)).scene;
    const drawn = [...entities.keys()].flatMap((id) => assertDefined(world.binder.getObject(id), id).children);
    expect(entities.size).toBeGreaterThan(2 * types.length);
    expect(drawn.filter((child) => !(child instanceof EntityObject))).toEqual([]);
  });
});
