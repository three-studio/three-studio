import {
  assertDefined,
  buildProfiles,
  createAssetId,
  createEntity,
  createMaterial,
  createModelEntity,
  createPrefabInstance,
  createStarterScene,
  insertEntity,
  materialKind,
  meshType,
  prefabFromEntities,
  prefabKind,
  scenesLoading,
  scenesPersistent,
  scriptType,
  serializeScene,
  writeDocument,
  type EntityTemplate,
} from '@three-studio/core';
import { writeGlb } from '@three-studio/project/copies/glb';
import sharp from 'sharp';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { commandLine, write } from './commandLine';

/**
 * A project with everything that reaches a build by a way of its own: an image
 * and a model that are loaded through copies, a model with files beside it, an
 * asset of a module's kind, a document of another's that names a second, a
 * material and a prefab, scripts that share a helper, a loading scene and a
 * persistent one. An image nothing names, too, for the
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
  await write(at('assets/models/Heavy.glb'), heavyModel());
  const beside = { buffers: [{ uri: 'Tri.bin' }], images: [{ uri: 'maps/rough.png' }, { uri: 'maps/albedo.png' }] };
  await write(at('assets/models/Tri/Tri.gltf'), JSON.stringify({ asset: { version: '2.0' }, ...beside }));
  await write(at('assets/models/Tri/Tri.bin'), 'a buffer');
  await write(at('assets/models/Tri/maps/albedo.png'), 'an image');
  await write(at('assets/models/Tri/maps/rough.png'), 'another image');
  await write(at('assets/signals/beep.signal'), 'a signal');
  await write(at('assets/signals/drone.signal'), 'another signal');
  await write(at('assets/scripts/lib/wave.ts'), 'export const wave = (time: number): number => Math.sin(time);\n');
  for (const name of ['Bob', 'Spin']) {
    const source = [
      `import { Behaviour } from '@three-studio/runtime';`,
      `import { wave } from './lib/wave';`,
      `export default class ${name} extends Behaviour { height = wave(1); }`,
    ].join('\n');
    await write(at(`assets/scripts/${name}.ts`), source);
  }

  const brick = await idOf('assets/textures/brick.png');
  const { manifest } = await project.listAssets();
  const { settings } = assertDefined(manifest.assets.find(({ id }) => id === brick), 'the brick');
  await project.setAssetSettings('assets/textures/brick.png', { ...settings, maxSize: 64 });

  const material = createAssetId();
  const brickwork = writeDocument(registries, materialKind, { ...createMaterial(), colorMap: brick });
  await project.createDocument(materialKind.id, 'Brickwork', brickwork, material);
  const crate = createEntity('Crate', [{ ...meshType.create(), materialId: material }]);
  const prefab = prefabFromEntities('Crate', sceneOf(crate), crate.entity.id);
  await project.createDocument(prefabKind.id, 'Crate', writeDocument(registries, prefabKind, prefab), prefab.id);

  const tuningId = createAssetId();
  const slow = samplesCore.tuningOf(await idOf('assets/signals/drone.signal'));
  await project.createDocument(samplesCore.tuningKind.id, 'Slow', writeDocument(registries, samplesCore.tuningKind, slow), tuningId);

  const added = async (name: string, entity: EntityTemplate) =>
    (await project.createScene(name, serializeScene(registries, sceneOf(entity)))).scene.id;
  await cli.place(createPrefabInstance(prefab.id));
  await cli.place({ ...scriptType.create(), assetId: await idOf('assets/scripts/Spin.ts') });
  await cli.place({ ...samplesCore.relayType.create(), tuningId });
  const { sceneId: main } = await project.load(null);
  const yard = await added('Yard', createModelEntity(await idOf('assets/models/Heavy.glb'), 'Heavy'));
  const signalId = await idOf('assets/signals/beep.signal');
  const loading = await added('Loading', createEntity('Beep', [{ ...samplesCore.beaconType.create(), signalId }]));
  const hud = await added('Hud', createModelEntity(await idOf('assets/models/Tri/Tri.gltf'), 'Tri'));

  const web = { ...assertDefined(buildProfiles.default[0], 'the default profile'), scenes: [main, yard] };
  await project.setSettings({
    [scenesLoading.id]: loading,
    [scenesPersistent.id]: [hud],
    [buildProfiles.id]: [web, { ...web, id: 'all', name: 'Everything', includeAllAssets: true }],
  });
  return cli;
}

function sceneOf(entity: EntityTemplate) {
  const scene = createStarterScene();
  insertEntity(scene, entity);
  return scene;
}

/** A model of one grid, past the 2 MiB from which a model is loaded through a copy, its geometry made smaller. */
function heavyModel(): Buffer {
  const side = 220;
  const vertices = Array.from({ length: side * side }, (_, at) => ({ at, x: at % side, y: Math.floor(at / side) }));
  const positions = vertices.flatMap(({ x, y }) => [x, y, Math.sin(x) * Math.cos(y)]);
  const normals = vertices.flatMap(() => [0, 0, 1]);
  const indices = vertices
    .filter(({ x, y }) => x < side - 1 && y < side - 1)
    .flatMap(({ at }) => [at, at + 1, at + side, at + 1, at + side + 1, at + side]);

  const views = [Float32Array.from(positions), Float32Array.from(normals), Uint32Array.from(indices)].map(({ buffer }) => Buffer.from(buffer));
  const bin = Buffer.concat(views);
  const startOf = (index: number): number => views.slice(0, index).reduce((bytes, view) => bytes + view.length, 0);
  return writeGlb({
    bin,
    json: {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: vertices.length, type: 'VEC3', min: [0, 0, -1], max: [side - 1, side - 1, 1] },
        { bufferView: 1, componentType: 5126, count: vertices.length, type: 'VEC3' },
        { bufferView: 2, componentType: 5125, count: indices.length, type: 'SCALAR' },
      ],
      bufferViews: views.map(({ length }, index) => ({ buffer: 0, byteOffset: startOf(index), byteLength: length })),
      buffers: [{ byteLength: bin.length }],
    },
  });
}
