import {
  assertDefined,
  buildProfiles,
  createAssetId,
  createEntity,
  createPrefabInstance,
  createStarterScene,
  insertEntity,
  prefabFromEntities,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  serializeScene,
  writeDocument,
  type CoreRegistries,
  type EntityTemplate,
  type SceneId,
} from '@three-studio/core';
import sharp from 'sharp';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { commandLine, write } from './commandLine';

/**
 * A project with everything that reaches a build by a way of its own: an image
 * loaded through a copy, a prefab that names it, a document that names an asset,
 * a file of its own for each scene, the assets of a kind that ship as one file,
 * a loading scene and a persistent one. An image nothing names, too, for the
 * profile `all`.
 */
export async function wholeProject() {
  const cli = await commandLine();
  const { project, registries, at, idOf } = cli;
  samplesCore.activate(registries);
  samplesProject.activate(registries);

  const image = sharp({ create: { width: 200, height: 100, channels: 3, background: '#a52' } });
  await write(at('assets/textures/brick.png'), await image.png().toBuffer());
  await write(at('assets/textures/spare.png'), 'an image');
  for (const name of ['beep', 'chime', 'drone', 'gate']) await write(at(`assets/signals/${name}.signal`), `a ${name}`);
  await write(at('assets/programs/Bob.program'), 'rise\nfall');
  await write(at('assets/programs/Spin.program'), 'turn');

  const brick = await idOf('assets/textures/brick.png');
  const { manifest } = await project.listAssets();
  const { settings } = assertDefined(manifest.assets.find(({ id }) => id === brick), 'the brick');
  await project.setAssetSettings('assets/textures/brick.png', { ...settings, maxSize: 64 });

  const tuningId = createAssetId();
  const slow = samplesCore.tuningOf(await idOf('assets/signals/drone.signal'));
  await project.createDocument(samplesCore.tuningKind.id, 'Slow', writeDocument(registries, samplesCore.tuningKind, slow), tuningId);
  const held = [
    { ...samplesCore.boxType.create(), imageId: brick },
    { ...samplesCore.relayType.create(), tuningId },
  ];
  const crate = createEntity('Crate', held);
  const prefab = prefabFromEntities('Crate', sceneOf(registries, crate), crate.entity.id);
  await project.createDocument(prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);

  await cli.place(createPrefabInstance(prefab.id));
  await cli.place({ ...samplesCore.runnerType.create(), programId: await idOf('assets/programs/Spin.program') });
  const { sceneId: main } = await project.load(null);
  /** One more scene, of a beacon that sounds this signal. */
  const added = async (name: string, signal: string): Promise<SceneId> => {
    const signalId = await idOf(`assets/signals/${signal}.signal`);
    const scene = sceneOf(registries, createEntity(name, [{ ...samplesCore.beaconType.create(), signalId }]));
    return (await project.createScene(name, serializeScene(registries, scene))).scene.id;
  };
  const yard = await added('Yard', 'gate');
  const loading = await added('Loading', 'beep');
  const hud = await added('Hud', 'chime');

  const web = { ...assertDefined(buildProfiles.default[0], 'the default profile'), scenes: [main, yard] };
  await project.setSettings({
    [scenesLoading.id]: loading,
    [scenesPersistent.id]: [hud],
    [buildProfiles.id]: [web, { ...web, id: 'all', name: 'Everything', includeAllAssets: true }],
  });
  return cli;
}

function sceneOf(registries: CoreRegistries, entity: EntityTemplate) {
  const scene = createStarterScene(registries);
  insertEntity(scene, entity);
  return scene;
}
