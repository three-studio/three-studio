import { createServer, request } from 'node:http';
import { assertDefined, noOverrides } from '@three-studio/core';
import { describe, expect, it, onTestFinished } from 'vitest';
import { DeviceLink } from '../../../apps/desktop/src/main/devices/deviceLink';
import { createDeviceHandler } from '../../../apps/desktop/src/main/devices/routes';
import { projectWith } from '../../../packages/project/test/shipping';
import { backendRegistries } from './backendRegistries';

const registries = backendRegistries();
const TOKEN = 'abcdefghijKLMNOPQRST01';

/**
 * What a device asks of a launch: a glTF that names its buffer and an image one
 * folder down, with a space in it, and a file beside it that it does not name;
 * an OBJ, whose material library names its map.
 */
async function served() {
  const { project, launched } = await projectWith(registries, {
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
  const launch = await launched();
  const link = new DeviceLink({ currentLaunch: () => launch.id, clientOptions: () => ({ stats: false }), onChange: () => undefined });
  const server = createServer(
    createDeviceHandler({
      registries,
      token: () => TOKEN,
      templateDir: project.path,
      clientDir: project.path,
      launch: () => launch,
      launchOptions: noOverrides,
      link,
      transport: () => 'http',
      isOwnHost: () => true,
      onRequest: () => undefined,
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(async () => {
    link.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the server listens on no port');
  const { port } = address;

  /** The model of this file, and what the server answers under its id: the path is sent as it is written, where `fetch` would resolve its dots. */
  return (fileName: string) => {
    const model = assertDefined([...launch.assets.values()].find(({ path }) => path.endsWith(fileName)), fileName);
    return (path: string) =>
      new Promise<{ status: number | undefined; type: string | undefined; body: string }>((resolve, reject) => {
        const sent = request({ host: '127.0.0.1', port, path: `/${TOKEN}/game/assets/${model.id}/${path}`, agent: false }, (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            resolve({ status: response.statusCode, type: response.headers['content-type'], body: Buffer.concat(chunks).toString() });
          });
        });
        sent.on('error', reject);
        sent.end();
      });
  };
}

describe('a model’s side files, asked of the device server', () => {
  it('are what the glTF names, beside it', async () => {
    const ask = (await served())('Tri.gltf');

    expect(await ask('Tri.gltf')).toMatchObject({ status: 200, type: 'model/gltf+json' });
    expect(await ask('Tri.bin')).toMatchObject({ status: 200, body: 'buffer bytes' });
    expect(await ask('textures/Tri%20Color.png')).toMatchObject({ status: 200, body: 'image bytes' });
  });

  it('are no file it does not name, and no way out', async () => {
    const ask = (await served())('Tri.gltf');

    expect((await ask('Secret.txt')).status).toBe(404);
    expect((await ask('%2e%2e/models/Tri.bin')).status).toBe(404);
    expect((await ask('%2e%2e%2fSecret.txt')).status).toBe(404);
  });

  it('are the OBJ’s material library and its map', async () => {
    const ask = (await served())('Crate.obj');

    const library = await ask('mats/Crate.mtl');
    expect(library.status).toBe(200);
    expect(library.body).toContain('newmtl Crate');
    expect((await ask('mats/wood.png')).status).toBe(200);
  });
});
