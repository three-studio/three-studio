import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/run';
import type { GameBuilder } from '../src/terminal';
import { commandLine } from './commandLine';

/*
 * `build` and `verify` ask what the root hands them, and hold nothing of how a
 * game is built: that is a module's, which only the root names.
 */

async function handed(builder: GameBuilder | null) {
  const { registries, playerRoots, project } = await commandLine();
  const command = async (...args: string[]) => {
    const printed: string[] = [];
    const said: string[] = [];
    const print = (text: string): void => void printed.push(text);
    const say = (text: string): void => void said.push(text);
    const status = await run(args, { registries, playerRoots, builder, print, say });
    return { status, printed, said };
  };
  return { project, command };
}

describe('a command line that is handed what builds a game', () => {
  const builder: GameBuilder = {
    build: async ({ path }, { profileId, folder }, onStep) => {
      onStep('Stacking');
      const profile = { id: profileId ?? 'active', name: 'Tower' };
      return { profile, folder, sceneCount: 2, assetCount: 3, report: `of ${path}`, warnings: ['It leans.'] };
    },
    verify: async (folder) => ({ ok: false, missing: [folder], changed: [], unexpected: [] }),
  };

  it('prints what was built, and says the steps and the warnings on the way', async () => {
    const { project, command } = await handed(builder);

    expect(await command('build', project.path, '--out', 'tower', '--profile', 'high')).toEqual({
      status: 0,
      printed: [`Profile  Tower (high)\nFolder   ${resolve('tower')}\nScenes   2\nAssets   3\n\nof ${project.path}`],
      said: ['Stacking', 'Warning: It leans.'],
    });
    expect((await command('build', project.path, '--out', 'tower')).printed.join()).toContain('(active)');
  });

  it('compares a folder through it', async () => {
    const { command } = await handed(builder);
    expect(await command('verify', 'tower')).toEqual({ status: 1, printed: [`Missing: ${resolve('tower')}`], said: [] });
  });
});

describe('a command line that is handed nothing', () => {
  it('says so of a build and of a comparison, and still checks', async () => {
    const { project, command } = await handed(null);
    const none = { status: 1, printed: [], said: ['Error: This command line builds no game: the module that does is not in it.'] };

    expect(await command('build', project.path, '--out', 'tower')).toEqual(none);
    expect(await command('verify', 'tower')).toEqual(none);
    expect((await command('check', project.path)).status).toBe(0);
  });
});
