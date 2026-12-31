import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  activateCore,
  componentsOf,
  componentsToAdd,
  createEntity,
  decodeScene,
  emptyLayoutPreferences,
  insertEntity,
  serializeScene,
  setComponentsOf,
  unwrap,
  type ComponentDoc,
  type ComponentTypeId,
  type EntityId,
} from '@three-studio/core';
import { CHANNELS } from '@three-studio/host-api';
import { activateBackend, createBackendRegistries, createProject } from '@three-studio/project';
import { parts as backendParts } from './modules/backend.ts';
import { parts as coreParts } from './modules/core.ts';

/*
 * A project made and built in Node by the packages alone: `node project.ts`,
 * with a folder, leaves it there as `Outside`, its build as `built`, and what
 * a host answers the editor's window that opens on it as `answers.json`.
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
    onAssetsChanged: () => undefined,
  },
  'Outside',
  work,
);
const scriptPath = 'assets/scripts/Spinner.ts';
const spinner = `import { Behaviour } from '@three-studio/runtime';

export default class Spinner extends Behaviour {
  onUpdate(delta: number): void {
    this.transform.rotation.y += delta;
  }
}
`;
await project.writeAssets(() => writeFile(join(project.path, scriptPath), spinner));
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

/** Puts a component of this type on an entity, with what the type requires. */
const add = (entityId: EntityId, type: ComponentTypeId): void => {
  const held = componentsOf(registries, scene, entityId);
  const added = componentsToAdd(registries, { scene, entityId, type, held });
  if (added === null) throw new Error(`An entity cannot hold "${type}" with what it requires.`);
  setComponentsOf(scene, entityId, [...held, ...added.map(filled)]);
};

// A project starts with a ground that is only drawn, and a player falls through it: the game is then the picture of an
// empty sky, with no fault to report. It gets what makes it solid: the type others require and that requires nothing.
const ground = [...scene.entities.values()].find(({ name }) => name === 'Ground');
if (ground === undefined) throw new Error('A project no longer starts with a ground.');
const required: ReadonlySet<string> = new Set(types.flatMap(({ requires }) => requires.map(({ type }) => type)));
for (const { id, requires } of types) if (required.has(id) && requires.length === 0) add(ground.id, id);

// In a ring, each facing the middle and the golden angle from the one before it: whatever the game is seen from, a
// camera or a player, has those that come right after it in view, not at its sides.
for (const [index, { id, label, onePerScene }] of types.entries()) {
  // What a new scene starts with already: a second one is not drawn, and the game says so.
  if (onePerScene && [...scene.entities.keys()].some((entityId) => componentsOf(registries, scene, entityId).some(({ type }) => type === id))) continue;
  const template = createEntity(label);
  const angle = index * Math.PI * (3 - Math.sqrt(5));
  template.entity.transform.position = [6 * Math.sin(angle), 1, 6 * Math.cos(angle)];
  template.entity.transform.rotation = [0, angle, 0];
  insertEntity(scene, template);
  add(template.entity.id, id);
}
await project.saveScene(scenePath, serializeScene(registries, scene));

// By the installed module that builds games, whichever it is, with the player its own package holds.
const builders = backendParts.flatMap((part) => ('gameBuilder' in part ? [part.gameBuilder({ registries, playerRoots: [] })] : []));
if (builders.length !== 1) throw new Error(`${builders.length} modules build a game, where one does.`);
for (const builder of builders) {
  const { warnings } = await builder.build(project, { profileId: null, folder: join(work, 'built') }, () => undefined);
  if (warnings.length > 0) throw new Error(warnings.join('\n'));
}

const answers = {
  [CHANNELS.project.open.name]: await project.load(null),
  [CHANNELS.assets.list.name]: await project.listAssets(),
  [CHANNELS.settings.application.name]: {},
  [CHANNELS.preferences.loadLayouts.name]: emptyLayoutPreferences(),
};
await writeFile(join(work, 'answers.json'), JSON.stringify(answers));
console.log(`${types.length} component types: ${types.map(({ id }) => id).join(', ')}`);
