import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { request as httpRequest, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSETS_DIR,
  CACHE_DIR,
  SCENES_DIR,
  assertDefined,
  noOverrides,
  createEmptyScene,
  decodeBuildManifest,
  decodeScene,
  fixedId,
  insertEntity,
  serializeScene,
  unwrap,
  type SettingsValues,
  type AssetKind,
} from '@three-studio/core';
import { devicesLaunchForceWebGL, devicesLaunchMaxPixelRatio, devicesLaunchStats } from '@three-studio/devices/core';
import { encodeLaunchSnapshot, receiveLaunch, type LaunchSnapshot } from '@three-studio/devices/host-api';
import { createProject, type GameContents, type Project } from '@three-studio/project';
import { describe, expect, it as base } from 'vitest';
import { pngOf } from '../../../apps/desktop/test/png';
import { settingsWith } from '../../../packages/core/test/fixtures';
import { sidecarText } from '../../../packages/project/test/registries';
import * as samplesCore from '../../../test/samples/core';
import * as samplesProject from '../../../test/samples/project';
import { isOwnHost } from '../src/backend/addresses';
import { DeviceLink } from '../src/backend/deviceLink';
import { createLaunch, type Launch } from '../src/backend/launch';
import { createDeviceHandler } from '../src/backend/routes';
import { WAITING_PAGE } from '../src/backend/waitingPage';
import { portOf } from './portOf';
import { builtInRegistries } from './registries';

const registries = builtInRegistries();
samplesCore.activate(registries);
samplesProject.activate(registries);

/*
 * The routes, over a real socket: what a phone asks for, and what it is
 * answered — from the launch in memory, from the project's files by id, and
 * from the prebuilt player. Requests go through `node:http` rather than
 * `fetch`, which would not let a test choose the `Host` it sends.
 */

const TOKEN = 'abcdefghijKLMNOPQRST01';
const PLAYER_MODULE = '<script type="module" src="./player/player.js"></script>';
const TEMPLATE_HTML = `<!doctype html><html><head>${PLAYER_MODULE}</head><body>player</body></html>`;
const CLIENT_JS = '/* the device client */';
const TEX_BRICK = fixedId('asset', 'tex-brick');
const SIGNAL_HORN = fixedId('asset', 'signal-horn');

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function hello(device: string): Record<string, unknown> {
  return {
    v: 1,
    device,
    launch: null,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15',
    screen: { width: 1512, height: 982, dpr: 2 },
    secureContext: true,
    state: 'waiting',
    backend: null,
    error: null,
  };
}

const under = (path: string): string => `/${TOKEN}/${path}`;

async function writeAsset(project: Project, path: string, id: string, kind: AssetKind, contents: string): Promise<void> {
  const file = join(project.path, path);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, contents, 'utf8');
  await writeFile(
    `${file}.meta.json`,
    sidecarText(id, kind, {}, registries),
    'utf8',
  );
}

/** One project, one launch and one server for the file, asked over a socket of its own each time. */
async function serve() {
  const parent = await mkdtemp(join(tmpdir(), 'studio-routes-'));
  const project = await createProject({ registries, playerRoots: [], onAssetsChanged: () => undefined }, 'Races', parent);
  /** The project's scene in the file of that name. */
  const sceneAt = async (file: string) =>
    assertDefined((await project.load(null)).scenes.find((scene) => scene.path.endsWith(file)), file);

  // The project's one scene, before the others below join it.
  const opened = await project.load(null);
  const main = assertDefined(opened.scenes[0], 'the project’s scene');

  await writeAsset(project, `${ASSETS_DIR}/textures/brick.png`, TEX_BRICK, 'texture', 'source bytes');

  await writeAsset(project, `${ASSETS_DIR}/signals/horn.signal`, SIGNAL_HORN, 'sample.signal', 'a horn');

  await mkdir(join(project.path, ASSETS_DIR, 'programs'), { recursive: true });
  await writeFile(join(project.path, ASSETS_DIR, 'programs', 'Spin.program'), 'turn', 'utf8');

  // A second scene, and one whose id holds slashes: an id is any text that is
  // not empty, and the route has to carry one in a URL a segment at a time.
  const other = createEmptyScene();
  const otherSceneJson = `${serializeScene(registries, other)}\n`;
  await writeFile(join(project.path, SCENES_DIR, 'Other.scene.json'), otherSceneJson, 'utf8');
  await mkdir(join(project.path, SCENES_DIR, 'levels'), { recursive: true });
  const slashed = serializeScene(registries, { ...createEmptyScene(), id: fixedId('scene', 'levels/Two') });
  await writeFile(join(project.path, SCENES_DIR, 'levels', 'Two.scene.json'), slashed, 'utf8');

  const slashedId = (await sceneAt('Two.scene.json')).id;
  const scene = unwrap(decodeScene(registries, opened.sceneJson), 'Scene file');
  insertEntity(scene, samplesCore.boxEntity('Unsaved Crate'));
  const snapshot: LaunchSnapshot = {
    entry: { id: main.id, name: main.name, scene },
    libraries: new Map(),
    settings: opened.project.settings,
  };
  const source = receiveLaunch(registries, encodeLaunchSnapshot(registries, snapshot));
  /** A launch of what is on screen, what the game holds changed by hand first. */
  const launchOf = (change: (game: GameContents) => GameContents): Promise<Launch> =>
    createLaunch({ path: project.path, gameContents: async (given) => change(await project.gameContents(given)) }, source);

  // A scaled copy, given by hand: what a device should download in place of
  // the source, under the source's name.
  const copy = `${CACHE_DIR}/imported/tex-brick/copy.png`;
  await mkdir(join(project.path, CACHE_DIR, 'imported', 'tex-brick'), { recursive: true });
  await writeFile(join(project.path, copy), 'scaled bytes', 'utf8');
  const launch = await launchOf((game) => ({
    ...game,
    assets: game.assets.map((part) => (part.entry.id === TEX_BRICK ? { ...part, file: join(project.path, copy) } : part)),
  }));
  const { id: programId } = assertDefined(
    (await project.listAssets()).manifest.assets.find((asset) => asset.kind === 'sample.program'),
    'the program',
  );

  const templateDir = join(parent, 'player');
  await mkdir(join(templateDir, 'player'), { recursive: true });
  await writeFile(join(templateDir, 'index.html'), TEMPLATE_HTML, 'utf8');
  await writeFile(join(templateDir, 'player', 'player.js'), '// player', 'utf8');
  await writeFile(join(templateDir, 'favicon.svg'), '<svg/>', 'utf8');
  const clientDir = join(parent, 'device-client');
  await mkdir(clientDir, { recursive: true });
  await writeFile(join(clientDir, 'client.js'), CLIENT_JS, 'utf8');
  // Beside the client, where a path taken from a request could reach it.
  await writeFile(join(clientDir, 'index.html'), 'not served', 'utf8');

  /** What the server answers from now, which a test may change. */
  const now: { current: Launch | null; launchOptions: SettingsValues } = { current: launch, launchOptions: noOverrides() };
  const link = new DeviceLink({
    currentLaunch: () => now.current?.id ?? null,
    clientOptions: () => ({ stats: now.launchOptions.get(devicesLaunchStats) }),
    onChange: () => undefined,
  });
  const server = createServer(
    createDeviceHandler({
      token: () => TOKEN,
      templateDir,
      clientDir,
      launch: () => now.current,
      launchOptions: () => now.launchOptions,
      link,
      transport: () => 'http',
      isOwnHost: (host) => isOwnHost(host, [], 'Mac'),
      onRequest: () => undefined,
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = portOf(server);

  /**
   * A request and its answer. `withheld` declares a body of that many bytes and
   * never sends it: an answer that arrives anyway was given without reading it.
   */
  function ask(
    path: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string | Buffer;
      withheld?: number;
    } = {},
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const sent = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: options.method ?? 'GET',
          headers: {
            host: `127.0.0.1:${port}`,
            ...(options.body === undefined
              ? {}
              : { 'content-length': String(Buffer.byteLength(options.body)) }),
            ...(options.withheld === undefined
              ? {}
              : { 'content-length': String(options.withheld) }),
            ...options.headers,
          },
          agent: false,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks),
            });
            if (options.withheld !== undefined) sent.destroy();
          });
        },
      );
      sent.on('error', reject);
      if (options.withheld !== undefined) sent.flushHeaders();
      else sent.end(options.body);
    });
  }

  /** A device's message, from the page's own origin unless told otherwise. */
  function post(
    type: string,
    body: unknown,
    headers: Record<string, string> = { origin: `http://127.0.0.1:${port}` },
  ): Promise<Answer> {
    return ask(under(`__studio/${type}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  /** A device's event stream, read through `fetch` as a page's `EventSource` would. */
  async function listen(device: string, token = TOKEN) {
    const response = await fetch(`http://127.0.0.1:${port}/${token}/__studio/events?device=${device}`);
    const reader = assertDefined(response.body, 'the stream').getReader();
    const decoder = new TextDecoder();
    let text = '';
    return {
      response,
      /** Reads until what arrived satisfies `done`, and returns all of it. */
      async until(done: (text: string) => boolean): Promise<string> {
        while (!done(text)) {
          const { value, done: ended } = await reader.read();
          if (ended) break;
          text += decoder.decode(value, { stream: true });
        }
        return text;
      },
      close: () => reader.cancel().catch(() => undefined),
    };
  }

  return {
    ...{ project, templateDir, link, source, launch, launchOf, now, port },
    ...{ otherSceneJson, slashedId, programId, sceneAt, ask, post, listen },
    async close() {
      link.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const it = base
  .extend('served', { scope: 'file' }, async ({}, { onCleanup }) => {
    const served = await serve();
    onCleanup(served.close);
    return served;
  })
  // Before each test, whatever the one before it served.
  .extend('fresh', { auto: true }, ({ served: { now, launch } }) => {
    now.current = launch;
    now.launchOptions = noOverrides();
    return null;
  });

describe('the token', () => {
  it('answers nothing at the root, and nothing to a wrong token', async ({ served: { ask } }) => {
    expect((await ask('/')).status).toBe(404);
    const wrong = await ask('/abcdefghijKLMNOPQRST02/');
    expect(wrong.status).toBe(404);
    expect(wrong.body.toString()).not.toContain(TOKEN);
    expect(wrong.body.toString()).toBe('Not found');
  });

  it('adds the slash a URL typed by hand leaves off', async ({ served: { ask } }) => {
    const answer = await ask(`/${TOKEN}`);

    expect(answer.status).toBe(308);
    expect(answer.headers['location']).toBe(`/${TOKEN}/`);
  });
});

describe('the page', () => {
  it('is the waiting page before anything is launched, with the client and no launch', async ({ served: { now, ask } }) => {
    now.current = null;

    const page = await ask(under(''));

    expect(page.status).toBe(200);
    const html = page.body.toString();
    expect(html).toBe(
      WAITING_PAGE.replace('<head>', '<head>\n    <script src="__studio/client.js" data-launch=""></script>'),
    );
    expect(html).toContain('id="studio-state"');
    expect(page.headers['cache-control']).toBe('no-store');
    expect((await ask(under('game/build.json'))).status).toBe(404);
    expect((await ask(under('game/programs.json'))).status).toBe(404);
  });

  it('is the player once a launch is current, with the client before its module', async ({ served: { launch, ask } }) => {
    const page = await ask(under(''));

    expect(page.status).toBe(200);
    expect(page.body.toString()).toBe(
      TEMPLATE_HTML.replace(
        '<head>',
        `<head>\n    <script src="__studio/client.js" data-launch="${launch.id}"></script>`,
      ),
    );
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['cache-control']).toBe('no-store');
  });

  it('leaves the player’s page on disk as an export copies it', async ({ served: { templateDir, ask } }) => {
    await ask(under(''));

    expect(await readFile(join(templateDir, 'index.html'), 'utf8')).toBe(TEMPLATE_HTML);
  });
});

describe('the device client', () => {
  it('is served, never kept', async ({ served: { ask } }) => {
    const answer = await ask(under('__studio/client.js'));

    expect(answer.status).toBe(200);
    expect(answer.body.toString()).toBe(CLIENT_JS);
    expect(answer.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('is the one file served from its folder', async ({ served: { ask } }) => {
    expect((await ask(under('__studio/index.html'))).status).toBe(404);
    expect((await ask(under('__studio/%2e%2e/index.html'))).status).toBe(404);
    expect((await ask(under('__studio/%2e%2e%2fdevice-client%2findex.html'))).status).toBe(404);
  });
});

describe('a device’s stream', () => {
  it('is an event stream that says how soon to come back, then what the link sends', async ({ served: { link, launch, listen } }) => {
    const stream = await listen('streamDevice0001');

    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(stream.response.headers.get('cache-control')).toBe('no-store');
    expect(await stream.until((text) => text.includes('\n\n'))).toMatch(/^retry: 2000\n\n/);

    link.launch(launch.id);
    const text = await stream.until((read) => read.includes('"type":"launch"'));
    expect(text).toContain(`data: {"v":1,"type":"launch","launch":"${launch.id}"}\n\n`);
    await stream.close();
  });

  it('is refused without a device, under a wrong token, and to HEAD', async ({ served: { ask } }) => {
    expect((await ask(under('__studio/events'))).status).toBe(400);
    expect((await ask(under('__studio/events?device=../x'))).status).toBe(400);
    expect((await ask('/abcdefghijKLMNOPQRST02/__studio/events?device=streamDevice0002')).status)
      .toBe(404);
    expect((await ask(under('__studio/events?device=streamDevice0002'), { method: 'HEAD' })).status)
      .toBe(404);
  });
});

describe('a device’s message', () => {
  it('is taken from the page’s origin, and lists the device', async ({ served: { link, post, listen } }) => {
    const stream = await listen('helloDevice00001');
    await stream.until((text) => text.includes('retry'));

    const answer = await post('hello', hello('helloDevice00001'));

    expect(answer.status).toBe(204);
    expect(answer.body.length).toBe(0);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(link.list().map((device) => device.id)).toContain('helloDevice00001');
    await stream.close();
  });

  it('is taken with a hidden origin when Fetch Metadata says it is the same', async ({ served: { post } }) => {
    const answer = await post('hello', hello('helloDevice00002'), {
      origin: 'null',
      'sec-fetch-site': 'same-origin',
    });

    expect(answer.status).toBe(204);
  });

  it.for<[string, Record<string, string>]>([
    ['a hidden origin alone', { origin: 'null' }],
    ['another site', { origin: 'http://evil.example' }],
    ['another scheme', { origin: `https://127.0.0.1:${'PORT'}` }],
    ['no origin at all', {}],
    ['another site that calls itself the same', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
  ])('is refused from %s, its body unread', async ([, given], { served: { port, ask } }) => {
    const headers = Object.fromEntries(
      Object.entries(given).map(([key, value]) => [key, value.replace('PORT', String(port))]),
    );

    const answer = await ask(under('__studio/hello'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      withheld: 100,
    });

    expect(answer.status).toBe(403);
    expect(answer.headers['connection']).toBe('close');
  });

  it('is refused past 64 KB, and closes the connection', async ({ served: { post } }) => {
    const answer = await post('hello', Buffer.alloc(64 * 1024 + 1, 0x20));

    expect(answer.status).toBe(413);
    expect(answer.headers['connection']).toBe('close');
  });

  it('is refused when it is not JSON', async ({ served: { post } }) => {
    expect((await post('hello', '{')).status).toBe(400);
  });

  it('is refused past 20 messages in 10 s from one device', async ({ served: { post, listen } }) => {
    const stream = await listen('rateDevice000001');
    await stream.until((text) => text.includes('retry'));
    const status = { v: 1, device: 'rateDevice000001', state: 'waiting', backend: null, error: null };

    for (let n = 0; n < 20; n += 1) expect((await post('status', status)).status).toBe(204);

    expect((await post('status', status)).status).toBe(429);
    await stream.close();
  });

  it('of a type it does not know changes nothing', async ({ served: { link, post } }) => {
    const before = link.list();

    expect((await post('unknown', hello('helloDevice00003'))).status).toBe(204);
    expect(link.list()).toEqual(before);
  });

  it('is not taken anywhere but under __studio, and its body is not read', async ({ served: { port, ask } }) => {
    const answer = await ask(under('game/build.json'), {
      method: 'POST',
      headers: { origin: `http://127.0.0.1:${port}` },
      withheld: 100,
    });

    expect(answer.status).toBe(404);
  });
});

describe('a device’s frame', () => {
  const png = pngOf(3, 2);
  type Served = Awaited<ReturnType<typeof serve>>;
  const originOf = ({ port }: Served): string => `http://127.0.0.1:${port}`;

  /**
   * A device listed, its stream open, and a frame asked of it: the request
   * its stream was sent. The answer is marked as handled, so that a case that
   * leaves it waiting does not fail the file once the link stops.
   */
  async function asked({ link, listen, post }: Served, device: string) {
    const stream = await listen(device);
    await stream.until((text) => text.includes('retry'));
    expect((await post('hello', hello(device))).status).toBe(204);
    const frame = link.requestScreenshot(device);
    frame.catch(() => undefined);
    const text = await stream.until((text) => text.includes('"type":"screenshot"'));
    const request = /"type":"screenshot","request":"([A-Za-z0-9]+)"/.exec(text)?.[1] ?? '';
    return { stream, frame, request };
  }

  /** The frame, posted as the client posts it. `withheld` declares a body and never sends it. */
  function upload(
    served: Served,
    query: string,
    options: { headers?: Record<string, string>; body?: Buffer; withheld?: number } = {},
  ): Promise<Answer> {
    return served.ask(under(`__studio/screenshot${query}`), {
      method: 'POST',
      headers: { origin: originOf(served), 'content-type': 'image/png', ...options.headers },
      ...(options.withheld === undefined ? { body: options.body ?? png } : { withheld: options.withheld }),
    });
  }

  it('is taken when it answers a request still waiting, which it resolves', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000001');

    const answer = await upload(served, `?request=${request}`);

    expect(answer.status).toBe(204);
    expect(answer.body.length).toBe(0);
    await expect(frame).resolves.toEqual({ bytes: png, width: 3, height: 2 });
    await stream.close();
  });

  it('is taken whatever the case of its media type, and its parameters', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000002');

    const answer = await upload(served, `?request=${request}`, {
      headers: { 'content-type': 'Image/PNG; charset=binary' },
    });

    expect(answer.status).toBe(204);
    await expect(frame).resolves.toMatchObject({ width: 3, height: 2 });
    await stream.close();
  });

  it('is refused from another site, unread, and the request still waits', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000003');

    const refused = await upload(served, `?request=${request}`, {
      headers: { origin: 'http://evil.example' },
      withheld: 100,
    });
    expect(refused.status).toBe(403);
    expect(refused.headers['connection']).toBe('close');

    expect((await upload(served, `?request=${request}`)).status).toBe(204);
    await expect(frame).resolves.toMatchObject({ width: 3, height: 2 });
    await stream.close();
  });

  it.for<[string, string]>([
    ['naming no request', ''],
    ['naming a path', '?request=../x'],
  ])('is refused %s, unread, and the request still waits', async ([, query], { served }) => {
    const device = query === '' ? 'shotDevice000004' : 'shotDevice000005';
    const { stream, frame, request } = await asked(served, device);

    const refused = await upload(served, query, { withheld: 100 });
    expect(refused.status).toBe(400);
    expect(refused.headers['connection']).toBe('close');

    expect((await upload(served, `?request=${request}`)).status).toBe(204);
    await expect(frame).resolves.toMatchObject({ width: 3, height: 2 });
    await stream.close();
  });

  it('is refused, unread, when it answers no request the server made', async ({ served }) => {
    const answer = await upload(served, '?request=Ab3dE6gH9jK2mN5p', { withheld: 100 });

    expect(answer.status).toBe(409);
    expect(answer.headers['connection']).toBe('close');
  });

  it('is refused, unread, once its request has been answered', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000006');
    expect((await upload(served, `?request=${request}`)).status).toBe(204);
    await frame;

    const again = await upload(served, `?request=${request}`, { withheld: 100 });

    expect(again.status).toBe(409);
    expect(again.headers['connection']).toBe('close');
    await stream.close();
  });

  it('is refused, unread, when it says it is not a PNG, and the request ends', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000007');

    const answer = await upload(served, `?request=${request}`, {
      headers: { 'content-type': 'application/json' },
      withheld: 100,
    });

    expect(answer.status).toBe(415);
    expect(answer.headers['connection']).toBe('close');
    await expect(frame).rejects.toThrow('Mac · Safari sent something that is not a PNG.');
    await stream.close();
  });

  it('is refused, unread, past 32 MB, and the request ends', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000008');

    const answer = await upload(served, `?request=${request}`, { withheld: 32 * 1024 * 1024 + 1 });

    expect(answer.status).toBe(413);
    expect(answer.headers['connection']).toBe('close');
    await expect(frame).rejects.toThrow(
      'The frame from Mac · Safari is over 32 MB. Lower the pixel ratio under Launch options.',
    );
    await stream.close();
  });

  it('is refused when its bytes are not a PNG, and the request ends', async ({ served }) => {
    const { stream, frame, request } = await asked(served, 'shotDevice000009');

    const answer = await upload(served, `?request=${request}`, { body: Buffer.from('not a png at all, not at all') });

    expect(answer.status).toBe(400);
    await expect(frame).rejects.toThrow('Mac · Safari sent something that is not a PNG.');
    await stream.close();
  });

  it('ends the request when its upload is cut short', async ({ served }) => {
    const { port } = served;
    const { stream, frame, request } = await asked(served, 'shotDevice000010');
    const sent = httpRequest({
      host: '127.0.0.1',
      port,
      path: under(`__studio/screenshot?request=${request}`),
      method: 'POST',
      headers: {
        host: `127.0.0.1:${port}`,
        origin: originOf(served),
        'content-type': 'image/png',
        'content-length': '1000',
      },
      agent: false,
    });
    sent.on('error', () => undefined);
    sent.write(png.subarray(0, 20));
    // Long enough on loopback for the server to have begun reading it.
    await new Promise((resolve) => setTimeout(resolve, 100));

    sent.destroy();

    await expect(frame).rejects.toThrow('The upload from Mac · Safari was cut short.');
    await stream.close();
  });
});

describe('build.json', () => {
  it('is the launch’s manifest, never kept', async ({ served: { launch, ask } }) => {
    const answer = await ask(under('game/build.json'));

    expect(answer.status).toBe(200);
    // With the factory's options, byte for byte what the launch was made with.
    expect(answer.body.toString()).toBe(JSON.stringify(launch.manifest));
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('gives its length to HEAD, and no body', async ({ served: { launch, ask } }) => {
    const answer = await ask(under('game/build.json'), { method: 'HEAD' });

    expect(answer.status).toBe(200);
    expect(answer.headers['content-length']).toBe(
      String(Buffer.byteLength(JSON.stringify(launch.manifest))),
    );
    expect(answer.body.length).toBe(0);
  });

  it('carries the launch options the renderer reads, as they are when it is asked for', async ({ served: { launch, now, ask } }) => {
    now.launchOptions = settingsWith([devicesLaunchForceWebGL, true], [devicesLaunchMaxPixelRatio, '1'], [devicesLaunchStats, true]);

    const answer = await ask(under('game/build.json'));

    const served = unwrap(decodeBuildManifest(JSON.parse(answer.body.toString())), 'build.json');
    expect(served.settings).toMatchObject({ 'rendering.forceWebGL': true, 'rendering.maxPixelRatio': 1 });
    expect(answer.headers['cache-control']).toBe('no-store');
    // What the launch keeps is the project's: unticked, the next one is too.
    expect(launch.manifest.settings['rendering.forceWebGL']).toBeUndefined();
  });
});

describe('the scenes', () => {
  it('answers the entry from the editor’s memory, with what the file lacks', async ({ served: { source, ask } }) => {
    const answer = await ask(under(`game/scenes/${encodeURIComponent(source.entry.id)}.json`));

    expect(answer.status).toBe(200);
    expect(answer.body.toString()).toBe(source.entry.sceneJson);
    expect(answer.body.toString()).toContain('Unsaved Crate');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('answers another scene with its file, byte for byte', async ({ served: { otherSceneJson, sceneAt, ask } }) => {
    const other = await sceneAt('Other.scene.json');

    const answer = await ask(under(`game/scenes/${encodeURIComponent(other.id)}.json`));

    expect(answer.status).toBe(200);
    expect(answer.body.toString()).toBe(otherSceneJson);
  });

  it('asks again about a scene’s file by its ETag, so one that has not changed is not sent again', async ({ served: { sceneAt, ask } }) => {
    const path = under(`game/scenes/${encodeURIComponent((await sceneAt('Other.scene.json')).id)}.json`);
    const first = await ask(path);
    expect(first.headers['cache-control']).toBe('no-cache');

    const again = await ask(path, { headers: { 'if-none-match': String(first.headers['etag']) } });

    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
  });

  it('finds an id that holds slashes, one segment at a time', async ({ served: { slashedId, ask } }) => {
    const path = slashedId.split('/').map(encodeURIComponent).join('/');

    const answer = await ask(under(`game/scenes/${path}.json`));

    expect(slashedId).toContain('/');
    expect(answer.status).toBe(200);
  });

  it('answers 404 for a scene the project does not have', async ({ served: { ask } }) => {
    expect((await ask(under('game/scenes/nobody.json'))).status).toBe(404);
    // Nor for the empty name, which is no scene's id.
    expect((await ask(under('game/scenes/.json'))).status).toBe(404);
  });
});

describe('the assets', () => {
  it('serves the scaled copy under the source’s name, kept with an ETag', async ({ served: { ask } }) => {
    const answer = await ask(under('game/assets/tex-brick/brick.png'));

    expect(answer.status).toBe(200);
    expect(answer.body.toString()).toBe('scaled bytes');
    expect(answer.headers['content-type']).toBe('image/png');
    expect(answer.headers['cache-control']).toBe('no-cache');
    expect(answer.headers['etag']).toMatch(/^W\/"/);
  });

  it('answers 304 with no body when the device’s copy is current', async ({ served: { ask } }) => {
    const first = await ask(under('game/assets/tex-brick/brick.png'));

    const again = await ask(under('game/assets/tex-brick/brick.png'), {
      headers: { 'if-none-match': String(first.headers['etag']) },
    });

    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
  });

  it('serves the source when there is no copy', async ({ served: { ask } }) => {
    const answer = await ask(under(`game/assets/${SIGNAL_HORN}/horn.signal`));

    expect(answer.status).toBe(200);
    // A file whose extension says nothing of its type.
    expect(answer.headers['content-type']).toBe('application/octet-stream');
    expect(answer.body.toString()).toBe('a horn');
  });

  it('answers 404 for a wrong name, an unknown id, and an asset that ships in its kind’s one file', async ({ served: { programId, ask } }) => {
    expect((await ask(under('game/assets/tex-brick/stone.png'))).status).toBe(404);
    expect((await ask(under('game/assets/nobody/brick.png'))).status).toBe(404);
    expect((await ask(under(`game/assets/${programId}/Spin.program`))).status).toBe(404);
  });
});

describe('a kind’s bundle', () => {
  it('is the launch’s, at the path its manifest gives, never kept', async ({ served: { launch, ask } }) => {
    const path = assertDefined(launch.manifest.bundles['sample.program'], 'the path of the programs');
    const answer = await ask(under(`game/${path}`));

    expect(answer.status).toBe(200);
    expect(answer.body.toString()).toContain('turn');
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('is served by its path alone, and is not there for a launch without one', async ({ served: { launchOf, now, ask } }) => {
    expect((await ask(under('game/program.json'))).status).toBe(404);
    expect((await ask(under('game/programs.json/programs.json'))).status).toBe(404);

    now.current = await launchOf((game) => ({ ...game, bundles: [] }));

    expect((await ask(under('game/programs.json'))).status).toBe(404);
  });
});

describe('the player', () => {
  it('serves its bundle as immutable, and nothing outside it', async ({ served: { ask } }) => {
    const bundle = await ask(under('player/player.js'));

    expect(bundle.status).toBe(200);
    expect(bundle.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect((await ask(under('player/%2e%2e/index.html'))).status).toBe(404);
  });

  it('serves its icon', async ({ served: { ask } }) => {
    const icon = await ask(under('favicon.svg'));

    expect(icon.status).toBe(200);
    expect(icon.headers['content-type']).toBe('image/svg+xml');
    expect(icon.headers['etag']).toMatch(/^W\/"/);
  });
});

describe('what is refused', () => {
  it('answers 403 to a Host this machine does not go by', async ({ served: { port, ask } }) => {
    const answer = await ask(under(''), { headers: { host: 'evil.example' } });

    expect(answer.status).toBe(403);
    expect(answer.body.toString()).toBe('Unknown host name');
    expect((await ask(under(''), { headers: { host: `localhost:${port}` } })).status).toBe(200);
  });

  it('answers 404 to anything but GET and HEAD, and to what is reserved', async ({ served: { ask } }) => {
    expect((await ask(under('game/build.json'), { method: 'POST' })).status).toBe(404);
    expect((await ask(under('__studio/x'))).status).toBe(404);
    expect((await ask(under('elsewhere.json'))).status).toBe(404);
  });

  it('says where to send no Referer, and not to sniff, on every answer', async ({ served: { port, ask, post } }) => {
    const answers = await Promise.all([
      ask(under('')),
      ask(under('game/build.json')),
      ask(under('game/assets/tex-brick/brick.png')),
      ask(under('player/player.js')),
      ask(`/${TOKEN}`),
      ask('/nothing/'),
      ask(under(''), { headers: { host: 'evil.example' } }),
      ask(under('__studio/client.js')),
      ask(under('__studio/events')),
      post('hello', hello('headerDevice0001')),
      post('hello', '{'),
      ask(under('__studio/screenshot?request=Ab3dE6gH9jK2mN5p'), {
        method: 'POST',
        headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'image/png' },
        withheld: 100,
      }),
      ask(under('__studio/hello'), {
        method: 'POST',
        headers: { origin: 'http://evil.example' },
        withheld: 100,
      }),
    ]);

    for (const answer of answers) {
      expect(answer.headers['referrer-policy']).toBe('no-referrer');
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
    }
  });
});
