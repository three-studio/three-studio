import { resolve } from 'node:path';
import { ENGINE_VERSION } from '@three-studio/core';
import { describe, expect, it } from 'vitest';
import { commandLine } from '../../../test/samples/commandLine';
import type { GameBuilder } from '../src/terminal';

/*
 * `build` and `verify` ask what the root hands them, and hold nothing of how a
 * game is built: that is a module's, which only the root names.
 */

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
    const { project, run } = await commandLine(undefined, async () => builder);

    expect(await run('build', project.path, '--out', 'tower', '--profile', 'high')).toEqual({
      status: 0,
      printed: [`Profile  Tower (high)\nFolder   ${resolve('tower')}\nScenes   2\nAssets   3\n\nof ${project.path}`],
      said: ['Stacking', 'Warning: It leans.'],
    });
    expect((await run('build', project.path, '--out', 'tower')).printed.join()).toContain('(active)');
  });

  it('compares a folder through it', async () => {
    const { run } = await commandLine(undefined, async () => builder);
    expect(await run('verify', 'tower')).toEqual({ status: 1, printed: [`Missing: ${resolve('tower')}`], said: [] });
  });
});

describe('a command line that is handed nothing', () => {
  it('says so of a build and of a comparison, and still checks', async () => {
    const { project, run } = await commandLine();
    const none = { status: 1, printed: [], said: ['Error: This command line builds no game: the module that does is not in it.'] };

    expect(await run('build', project.path, '--out', 'tower')).toEqual(none);
    expect(await run('verify', 'tower')).toEqual(none);
    expect((await run('check', project.path)).status).toBe(0);
  });
});

describe('a command badly written', () => {
  it.each([
    ['no command', [], 'No command given.'],
    ['a command there is not', ['package', '.'], '"package" is not a command.'],
    ['no project', ['build', '--out', 'x'], 'build takes the folder of a project.'],
    ['no folder', ['build', '.'], 'build takes --out, the folder to write the build into.'],
    // What a variable nobody set leaves: it would have been the folder the command is run in.
    ['a folder with nothing in its name', ['build', '.', '--out', ''], 'build takes --out, the folder to write the build into.'],
    ['a word too many', ['build', '.', 'dist', '--out', 'x'], '"dist" is one word too many.'],
    ['an option of another command', ['check', '.', '--out', 'x'], '--out and --profile are for build.'],
    ['no folder of a build', ['verify'], 'verify takes the folder of a build.'],
    ['an option there is not', ['build', '.', '--output', 'x'], "Unknown option '--output'"],
    ['an option with no value', ['build', '.', '--out'], "Option '--out <value>' argument missing"],
  ])('is said with how to write it, status 2: %s', async (_what, args, words) => {
    const { run } = await commandLine();

    const { status, printed, said } = await run(...args);

    expect(status).toBe(2);
    expect(printed).toEqual([]);
    expect(said.join('\n')).toContain(words);
    expect(said.join('\n')).toContain('build <project> --out <folder> [--profile <id>]');
  });

  it('is not one that asks how, or which version this is: both are printed', async () => {
    const { run } = await commandLine();

    const help = await run('--help');
    expect(help).toMatchObject({ status: 0, said: [] });
    expect(help.printed.join()).toContain('build <project> --out <folder> [--profile <id>]');
    expect(await run('build', '--help')).toEqual(help);
    expect(await run('--version')).toEqual({ status: 0, printed: [ENGINE_VERSION], said: [] });
  });
});
