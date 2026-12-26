import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

/*
 * A static server over an exported build, on 127.0.0.1, for Chrome to open
 * it from. Local and unthrottled: the first frame then measures the parse and
 * the load. What a network adds is read from the same folder gzipped, as a
 * host sends it, by a Chrome told to be slow (`slowFirstFrame`).
 */

/** What an exported build holds. A `.wasm` must be `application/wasm`, or it cannot compile while it streams. */
const TYPES: ReadonlyMap<string, string> = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ktx2', 'image/ktx2'],
  ['.glb', 'model/gltf-binary'],
  ['.gltf', 'model/gltf+json'],
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.woff2', 'font/woff2'],
]);

export function contentType(path: string): string {
  return TYPES.get(extname(path).toLowerCase()) ?? 'application/octet-stream';
}

/** The file a request names inside `root`, or `null` when it names one outside. */
function fileFor(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const target = resolve(root, `.${decoded.endsWith('/') ? `${decoded}index.html` : decoded}`);
  return target.startsWith(root + sep) ? target : null;
}

/** What a host compresses as it sends it. An image, a sound or a model is as small as it gets already. */
const COMPRESSED = /^text\/|json|svg|wasm/;

/**
 * Every file of the folder that a host would compress, by its path. Made whole
 * before the first request: compressing the player takes a quarter of a second,
 * which would be counted in the first frame of whoever asked first.
 */
async function compressed(root: string): Promise<ReadonlyMap<string, Buffer>> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return new Map(
    await Promise.all(
      files
        .filter((file) => COMPRESSED.test(contentType(file)))
        .map(async (file): Promise<[string, Buffer]> => [file, await promisify(gzip)(await readFile(file), { level: 9 })]),
    ),
  );
}

export interface StaticServer {
  /** With its trailing slash. */
  readonly url: string;
  close(): Promise<void>;
}

export async function serveFolder(root: string, options: { readonly gzip: boolean } = { gzip: false }): Promise<StaticServer> {
  const base = resolve(root);
  const small = options.gzip ? await compressed(base) : new Map<string, Buffer>();
  const server = createServer((request, response) => {
    void (async () => {
      const file = fileFor(base, new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      const info = file === null ? null : await stat(file).catch(() => null);
      if (file === null || info === null || !info.isFile()) {
        response.writeHead(404).end();
        return;
      }
      // Never cached: every launch is a first visit, and a fresh profile is
      // what makes it one — this keeps the server from being the exception.
      const headers = { 'content-type': contentType(file), 'cache-control': 'no-store' };
      const bytes = small.get(file);
      if (bytes === undefined) {
        response.writeHead(200, { ...headers, 'content-length': info.size });
        createReadStream(file).pipe(response);
      } else {
        response.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': bytes.length }).end(bytes);
      }
    })();
  });
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', () => listening()));
  const address = server.address();
  if (address === null || typeof address !== 'object') throw new Error('the server came up without a port');
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () => new Promise((closed) => server.close(() => closed())),
  };
}
