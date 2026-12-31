import { appendFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../../../test/samples/commandLine';
import { buildingCommandLine } from './building';

describe('verify', () => {
  async function built() {
    const cli = await buildingCommandLine();
    expect((await cli.run('build', cli.project.path, '--out', cli.out)).status).toBe(0);
    return cli;
  }

  it('finds a build as it was written, whatever its author keeps beside it', async () => {
    const { run, out } = await built();
    await write(join(out, 'README.md'), 'mine');

    expect(await run('verify', out)).toEqual({ status: 0, printed: ['Every file is as it was written.'], said: [] });
  });

  it('names each file changed, gone or added', async () => {
    const { run, out } = await built();
    await appendFile(join(out, 'index.html'), ' ');
    await rm(join(out, 'player', 'main.js'));
    await write(join(out, 'game', 'extra.js'), 'added');

    expect(await run('verify', out)).toEqual({
      status: 1,
      printed: ['Missing: player/main.js\nChanged: index.html\nNot in the build: game/extra.js'],
      said: [],
    });
  });

  it('says of a folder with no list that it cannot be compared, which is not that it differs', async () => {
    const { run, project } = await built();

    expect(await run('verify', project.path)).toEqual({
      status: 1,
      printed: [],
      said: ['Error: files.json is not in this folder, so there is nothing to check it against.'],
    });
  });
});
