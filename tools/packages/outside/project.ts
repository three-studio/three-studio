import { join } from 'node:path';
import {
  activateCore,
  componentsToAdd,
  createEntity,
  decodeScene,
  insertEntity,
  serializeScene,
  setComponentsOf,
  unwrap,
  type ComponentDoc,
} from '@three-studio/core';
import { activateBackend, createBackendRegistries, createProject } from '@three-studio/project';
import { parts as backendParts } from './modules/backend.ts';
import { parts as coreParts } from './modules/core.ts';

/*
 * A project made and built in Node by the packages alone: `node project.ts`,
 * with a folder, leaves it there as `Outside`, and its build as `built`.
 *
 * Its scene holds one entity of each component type registered, with what the
 * type asks for beside it. No type is named here, nor any module: one that is
 * added is placed, built and drawn with no line written for it.
 */
const registries = createBackendRegistries();
activateCore(registries);
for (const part of coreParts) part.activate(registries);
activateBackend(registries);
for (const part of backendParts) part.activate(registries);

const [, , work] = process.argv;
if (work === undefined) throw new Error('node project.ts <folder>');
const project = await createProject(
  {
    registries,
    // A build ships the player, and the command line's package is the one that holds it.
    playerRoots: [join(import.meta.dirname, 'node_modules/@three-studio/cli/dist')],
    onAssetsChanged: () => undefined,
  },
  'Outside',
  work,
);
const scriptPath = await project.createScript('Spinner');
const { manifest } = await project.listAssets();
const script = manifest.assets.find(({ path }) => path === scriptPath);
if (script === undefined) throw new Error(`${scriptPath} is not among the project's assets.`);

const { scenePath, sceneJson } = await project.load(null);
const scene = unwrap(decodeScene(registries, sceneJson), scenePath);
const types = [...registries.components.values()];

/** The component, the script in each of its slots that takes an asset of that kind. */
const filled = (component: ComponentDoc): ComponentDoc => {
  const definition = registries.components.get(component.type);
  if (definition === undefined) return component;
  const slots = Object.entries(definition.schema).filter(([, field]) => field.type === 'asset' && field.kind === script.kind);
  const held = Object.fromEntries(slots.map(([key]) => [key, script.id]));
  return unwrap(definition.decode({ ...component, ...held }, []), definition.id);
};

for (const [index, { id, label }] of types.entries()) {
  const template = createEntity(label);
  // Five to a row on the ground of the scene a project starts with, before its camera.
  template.entity.transform.position = [(index % 5) * 2.5 - 5, 1, -2.5 * Math.floor(index / 5)];
  insertEntity(scene, template);
  const components = componentsToAdd(registries, { scene, entityId: template.entity.id, type: id, held: [] });
  if (components === null) throw new Error(`An entity cannot hold "${id}" with what it requires.`);
  setComponentsOf(scene, template.entity.id, components.map(filled));
}
await project.saveScene(scenePath, serializeScene(registries, scene));

const { warnings } = await project.exportBuild(await project.buildProfile(null), join(work, 'built'), () => undefined);
if (warnings.length > 0) throw new Error(warnings.join('\n'));
console.log(`${types.length} component types: ${types.map(({ id }) => id).join(', ')}`);
