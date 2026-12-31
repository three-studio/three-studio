import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILD_LAYOUT, assertDefined } from '@three-studio/core';
import { verifyBuild } from '@three-studio/project-build/backend';
import { describe, expect, it } from 'vitest';
import { projectWith } from '../../../packages/project/test/shipping';
import { BUILD_FILES_NAME, parseBuildFileList } from '../../project-build/src/backend/folder/buildFiles';
import { builtFrom } from '../../project-build/test/building';
import { backendRegistries } from './backendRegistries';

const registries = backendRegistries();

/** What a model's file says, whose side files are these. */
const gltf = (buffers: readonly string[], images: readonly string[] = []): string =>
  JSON.stringify({ asset: { version: '2.0' }, buffers: buffers.map((uri) => ({ uri })), images: images.map((uri) => ({ uri })) });

/** An export of the project, where it put its model, and every file it lists. */
async function shipped(shop: Awaited<ReturnType<typeof projectWith>>, folder?: string) {
  const { out, build, warnings } = await builtFrom(shop, registries, folder);
  const model = assertDefined(Object.values(build.assets).find((path) => path.endsWith('.gltf')), 'the model in the build');
  const { files } = parseBuildFileList(JSON.parse(await readFile(join(out, BUILD_FILES_NAME), 'utf8')));
  return { out, warnings, model, listed: files.map(({ path }) => path), beside: join(out, BUILD_LAYOUT.game, model, '..') };
}

/*
 * `.gltf` and `.obj` name their companions inside the file, not by asset id, so
 * nothing the scene references accounts for them. A build that shipped the
 * model without them would load and draw nothing.
 */
describe('models that come with other files', () => {
  it('ships a glTF with its buffer and its images', async () => {
    const shop = await projectWith(registries, {
      'models/Tri/Tri.gltf': gltf(['Tri.bin'], ['maps/albedo.png', 'data:image/png;base64,AAAA']),
      'models/Tri/Tri.bin': 'binary',
      'models/Tri/maps/albedo.png': 'png',
    });

    const { out, warnings, model, listed, beside } = await shipped(shop);
    // A data URI is already inside the file and is not a path to copy.
    expect(warnings).toEqual([]);

    /*
     * One folder for the model and everything it names, named by all of them.
     * The side files keep their names — they are written *inside* the `.gltf`,
     * relative to it — and the folder is what carries the hash.
     */
    expect(model).toMatch(/^assets\/models\/Tri\/Tri\.[0-9a-f]{8}\/Tri\.gltf$/);
    expect(await readFile(join(beside, 'Tri.bin'), 'utf8')).toBe('binary');
    expect(await readFile(join(beside, 'maps', 'albedo.png'), 'utf8')).toBe('png');
    expect(listed).toEqual(
      expect.arrayContaining([
        `game/${model}`,
        `game/${model.replace('Tri.gltf', 'Tri.bin')}`,
        `game/${model.replace('Tri.gltf', 'maps/albedo.png')}`,
      ]),
    );
    expect((await verifyBuild(out)).ok).toBe(true);

    /*
     * A side file edited after an export used to keep its URL, the model's
     * name did not change, and a visitor who had seen the model was served the
     * old texture from the cache. Any of them changing is a new folder.
     */
    await shop.put('models/Tri/maps/albedo.png', 'repainted');
    const repainted = await shipped(shop);
    expect(repainted.model).not.toBe(model);
    expect(await readFile(join(repainted.beside, 'maps', 'albedo.png'), 'utf8')).toBe('repainted');
  });

  it('ships nothing a model names outside its own folder', async () => {
    // `%2e%2e` decodes to `..`. The name was checked before it was decoded, so
    // the export copied a file from beside the project into the build — and,
    // the same name joined onto the output, wrote it beside the build too.
    const shop = await projectWith(registries, { 'models/Tri.gltf': gltf(['%2e%2e/%2e%2e/%2e%2e/secret.txt']) });
    await writeFile(join(shop.root, 'secret.txt'), 'private', 'utf8');

    const { listed } = await shipped(shop, join('out', 'reaching'));

    expect(listed.some((path) => path.endsWith('secret.txt'))).toBe(false);
    // `out/reaching/assets/models` climbed three times is `out/`.
    expect(await readdir(join(shop.root, 'out'))).toEqual(['reaching']);
  });

  it('says so when a companion is named but missing', async () => {
    const { warnings } = await shipped(await projectWith(registries, { 'models/Gone.gltf': gltf(['Gone.bin']) }));

    // A silent half-export is the thing to avoid: the build runs and the model
    // is simply not there.
    expect(warnings.join(' ')).toMatch(/Gone\.bin/);
  });
});
