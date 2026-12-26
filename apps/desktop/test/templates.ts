import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A folder an export and the device server find a player and a device client in, neither of them built. */
export async function playerTemplates(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'studio-player-template-'));
  for (const [folder, name, text] of [
    ['player', 'index.html', '<html><head><title>Player</title></head></html>'],
    ['player', 'modules.json', '[]'],
    ['device-client', 'client.js', '// client'],
  ] as const) {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, name), text, 'utf8');
  }
  return root;
}
