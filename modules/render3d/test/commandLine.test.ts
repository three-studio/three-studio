import { modelType } from '@three-studio/render3d/core';
import { describe, expect, it } from 'vitest';
import { contentsOf, write } from '../../../test/samples/commandLine';
import { writeGlb } from '../../../test/samples/glb';
import { buildingCommandLine, shippedIn } from '../../project-build/test/building';
import { backendRegistries } from './backendRegistries';

/*
 * What the command line builds of a project's models is what the editor
 * exports, to the byte, a model's smaller copy being made by each.
 */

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

describe('a project of models, exported by the editor and its checkout built by the command line', () => {
  it('are the same bytes, of the smaller copy of one and of the files beside the other', async () => {
    const { at, idOf, place, buildOpen, buildCheckout, out } = await buildingCommandLine(backendRegistries());
    await write(at('assets/models/Heavy.glb'), heavyModel());
    const beside = { buffers: [{ uri: 'Tri.bin' }], images: [{ uri: 'maps/rough.png' }, { uri: 'maps/albedo.png' }] };
    await write(at('assets/models/Tri/Tri.gltf'), JSON.stringify({ asset: { version: '2.0' }, ...beside }));
    await write(at('assets/models/Tri/Tri.bin'), 'a buffer');
    await write(at('assets/models/Tri/maps/albedo.png'), 'an image');
    await write(at('assets/models/Tri/maps/rough.png'), 'another image');
    for (const file of ['Heavy.glb', 'Tri/Tri.gltf']) {
      await place({ ...modelType.create(), assetId: await idOf(`assets/models/${file}`) });
    }

    await buildOpen();
    const { built, copies } = await buildCheckout();

    expect(await contentsOf(built)).toEqual(await contentsOf(out));
    expect((await shippedIn(built)).filter((path) => path.startsWith('game/assets/'))).toEqual([
      'game/assets/models/Heavy.glb',
      // In a folder named by the content of the four: their names are written in the model.
      'game/assets/models/Tri/Tri/Tri.bin',
      'game/assets/models/Tri/Tri/Tri.gltf',
      'game/assets/models/Tri/Tri/maps/albedo.png',
      'game/assets/models/Tri/Tri/maps/rough.png',
    ]);
    expect(copies).toEqual([expect.stringMatching(/\.glb$/)]);
  });
});
