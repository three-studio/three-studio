import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { json } from 'node:stream/consumers';
import { isRecord } from '@three-studio/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { publish } from '../publish.ts';

/*
 * Against a registry of its own, in memory, with npm itself on the other end:
 * what npm says of a version nobody holds, and of one it could not send, is
 * what a publication cut short goes on from.
 */

describe('the packages, sent to a registry', () => {
  /** What the registry holds, by name, and each package in the order it took it. */
  const held = new Map<string, unknown>();
  const sent: string[] = [];
  /** A name it takes nothing for: a second factor nobody gave. */
  let refused = '';

  const answer = async (request: IncomingMessage): Promise<[status: number, body: unknown]> => {
    const name = decodeURIComponent(new URL(request.url ?? '', 'http://registry').pathname.slice(1));
    if (request.method !== 'PUT') return held.has(name) ? [200, held.get(name)] : [404, { error: 'not found' }];
    const body: unknown = await json(request);
    if (name === refused) return [403, { error: 'one-time password required' }];
    const versions = isRecord(body) && isRecord(body['versions']) ? Object.keys(body['versions']) : [];
    held.set(name, body);
    sent.push(...versions.map((version) => `${name}@${version}`));
    return [201, { ok: true }];
  };
  const server = createServer((request, response) => {
    void answer(request).then(([status, body]) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)));
  });

  /** A repository with a package that comes first by its name and last by its needs, and an app that is nobody's to install. */
  let repo = '';
  const said: string[] = [];

  beforeAll(async () => {
    repo = mkdtempSync(join(tmpdir(), 'publish-'));
    const write = (path: string, content: unknown): void => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), typeof content === 'string' ? content : JSON.stringify(content));
    };
    const at = (version: string, ...names: readonly string[]) => Object.fromEntries(names.map((name) => [`@sample/${name}`, version]));
    write('packages/core/package.json', { name: '@sample/core', version: '1.2.0' });
    write('packages/app/package.json', { name: '@sample/app', version: '1.2.0', dependencies: at('1.2.0', 'core', 'kit') });
    write('packages/kit/package.json', { name: '@sample/kit', version: '1.2.0' });
    write('modules/sparks/package.json', { name: '@sample/sparks', version: '1.2.0', peerDependencies: at('1.2.0', 'core', 'app') });
    write('apps/cli/package.json', { name: '@sample/cli', version: '1.2.0' });
    write('apps/desktop/package.json', { name: '@sample/desktop', version: '1.2.0', private: true });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('The registry has no port.');
    // Nothing of whoever runs this: neither the registry they use, nor their token, nor what npm keeps.
    write('npmrc', `registry=http://127.0.0.1:${address.port}/\n//127.0.0.1:${address.port}/:_authToken=nobody\n`);
    vi.stubEnv('npm_config_userconfig', join(repo, 'npmrc'));
    vi.stubEnv('npm_config_registry', `http://127.0.0.1:${address.port}/`);
    vi.stubEnv('npm_config_cache', join(repo, 'cache'));
    vi.stubEnv('npm_config_loglevel', 'silent');
    vi.spyOn(console, 'log').mockImplementation((line: string) => void said.push(line));
  });

  beforeEach(() => {
    held.clear();
    sent.length = 0;
    said.length = 0;
    refused = '';
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    server.close();
  });

  const all = ['@sample/core@1.2.0', '@sample/kit@1.2.0', '@sample/app@1.2.0', '@sample/sparks@1.2.0', '@sample/cli@1.2.0'];

  it('are only named, each after what it needs, until they are asked to go', async () => {
    await publish(repo, false);

    expect(sent).toEqual([]);
    expect(said.slice(0, -1)).toEqual(all);
    expect(said.at(-1)).toContain('--yes');
  }, 30_000);

  it('go in that order; cut short after the third, they go on from the fourth, and none goes twice', async () => {
    refused = '@sample/sparks';
    await expect(publish(repo, true)).rejects.toThrow('modules/sparks');
    expect(sent).toEqual(all.slice(0, 3));

    refused = '';
    await publish(repo, true);
    expect(sent).toEqual(all);
  }, 60_000);
});
