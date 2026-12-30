import { assertDefined } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { projectWith } from '../../../packages/project/test/shipping';
import { backendRegistries } from './backendRegistries';

/**
 * What a game holds of a model: a glTF that names its buffer and an image one
 * folder down, with a space in it, and a file beside it that it does not name;
 * an OBJ, whose material library names its map.
 */
async function sideFilesOf(fileName: string): Promise<string[]> {
  const { game } = await projectWith(backendRegistries(), {
    'models/Tri.gltf': JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'Tri.bin' }],
      images: [{ uri: 'textures/Tri%20Color.png' }],
    }),
    'models/Tri.bin': 'buffer bytes',
    'models/textures/Tri Color.png': 'image bytes',
    'models/Secret.txt': 'not named',
    'models/Crate.obj': 'mtllib mats/Crate.mtl\nv 0 0 0\n',
    'models/mats/Crate.mtl': 'newmtl Crate\nmap_Kd wood.png\n',
    'models/mats/wood.png': 'wood bytes',
  });
  const model = assertDefined((await game()).assets.find(({ entry }) => entry.path.endsWith(fileName)), fileName);
  return (await model.sideFiles()).map(({ name }) => name);
}

describe('a model’s side files, in what a game holds', () => {
  it('are what the glTF names, and nothing else beside it', async () => {
    expect(await sideFilesOf('Tri.gltf')).toEqual(['Tri.bin', 'textures/Tri Color.png']);
  });

  it('are the OBJ’s material library and its map', async () => {
    expect(await sideFilesOf('Crate.obj')).toEqual(['mats/Crate.mtl', 'mats/wood.png']);
  });
});
