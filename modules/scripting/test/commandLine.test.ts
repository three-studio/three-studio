import { scriptType } from '@three-studio/scripting/core';
import { describe, expect, it } from 'vitest';
import { write } from '../../../test/samples/commandLine';
import { buildingCommandLine } from '../../project-build/test/building';
import { backendRegistries } from './backendRegistries';

/*
 * What the command line says of a project's scripts: what `check` counts, and
 * where one that does not compile is wrong, in a line a terminal opens.
 */

const HELPER = 'export const wave = (time: number): number => Math.sin(time);\n';
const SPIN = [
  "import { Behaviour } from '@three-studio/runtime';",
  "import { wave } from './lib/wave';",
  'export default class Spin extends Behaviour { height = wave(1); }',
].join('\n');

/** A project of two files of script, one of them the other's helper. */
async function scripted() {
  const cli = await buildingCommandLine(backendRegistries());
  await write(cli.at('assets/scripts/lib/wave.ts'), HELPER);
  await write(cli.at('assets/scripts/Spin.ts'), SPIN);
  return cli;
}

describe('the scripts of a project', () => {
  it('are compiled by `check`, and counted', async () => {
    const { run, project } = await scripted();
    await project.rescan();

    expect(await run('check', project.path)).toEqual({ status: 0, printed: ['1 scene, 2 assets, 2 scripts: no error.'], said: [] });
  });

  it('are refused at the line that is wrong, by `check` and by `build`', async () => {
    const { run, project, at, out, idOf, place } = await scripted();
    await write(at('assets/scripts/Spin.ts'), 'export default class Spin {\n  speed = ;\n}\n');
    await project.rescan();
    // A build that runs no script is not refused for one.
    await place({ ...scriptType.create(), assetId: await idOf('assets/scripts/Spin.ts') });

    const checked = await run('check', project.path);
    expect(checked).toMatchObject({ status: 1, said: [] });
    expect(checked.printed).toEqual([expect.stringMatching(/^Error: assets\/scripts\/Spin\.ts:2:10 — /), '1 scene, 2 assets, 2 scripts: 1 error.']);

    const built = await run('build', project.path, '--out', out);
    expect(built).toMatchObject({ status: 1, printed: [] });
    expect(built.said.at(-1)).toContain('Scripts did not compile:\n  assets/scripts/Spin.ts:2:10');
  });
});
