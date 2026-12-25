import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isRecord } from '@three-studio/core';
import { runInPage, stringAt, type CdpSession } from '../perf/launch/cdp';
import { launchChrome } from '../perf/launch/chrome';
import { serveFolder, type StaticServer } from '../perf/launch/serve';
import { installOutside, run } from './outside.ts';

/*
 * The packages as whoever installs them gets them: packed, installed in a
 * folder outside the repository, then compiled, run and drawn there.
 *
 * In the repository an alias answers `@three-studio/*` with a source, one
 * `node_modules` lends each package what another one asked for, and Vite fills
 * in what only Vite knows. All of it hides a package that works nowhere else:
 * types that read as `any`, a page that throws as it loads, a need nobody
 * declared. Nothing here can borrow any of that.
 */

const repo = fileURLToPath(new URL('../..', import.meta.url));

/** The folder that keeps a picture of each page drawn, for someone to look at. None is kept unless it is given. */
const PICTURES = process.env['PICTURES'];

describe('the packages, installed outside the repository', () => {
  /** The folder of all this, gone when the run ends. */
  let folder = '';
  /** The project outside: installed, with nothing compiled yet. */
  let outside = '';
  /** What its `project.ts` made. */
  let work = '';

  const bin = (name: string, ...args: string[]): Promise<string> => run(join(outside, 'node_modules/.bin', name), args, outside);

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'outside-'));
    outside = join(folder, 'app');
    work = join(folder, 'work');
    await run('node', ['tools/packages/build.ts'], repo);
    await installOutside(outside);
    // Its own options and none of ours: strict, Node's resolution.
    await bin('tsc', '--init');
    // As the runtime's README has it done: the patch it ships is the one of the three it asks for.
    await run('node', [join(repo, 'node_modules/patch-package/index.js'), '--error-on-fail', '--patch-dir', 'node_modules/@three-studio/runtime/dist/patches'], outside);
    await run('node', ['project.ts', work], outside);
  });

  describe.concurrent('compiled and built', () => {
    it.each([
      ['page', 'a bundler', ['--module', 'esnext', '--moduleResolution', 'bundler']],
      ['page', 'Node', []],
      ['node', 'a bundler', ['--module', 'esnext', '--moduleResolution', 'bundler']],
      ['node', 'Node', []],
    ])('compile, their declarations too: tsconfig.%s.json, as %s finds them', async (program, _who, resolution) => {
      const compiled = bin('tsc', '--project', `tsconfig.${program}.json`, '--pretty', 'false', ...resolution);
      const said = await compiled.catch((cause: unknown) => {
        // It leaves so with a fault, which may be someone else's; with none to show, it did not compile.
        if (!String(cause).includes('error TS')) throw cause;
        return String(cause);
      });
      // A fault in the declarations of someone else's library is theirs.
      const faults = said.split(/\n(?=\S)/).filter((fault) => /(^|: )error TS/.test(fault) && !/^node_modules\/(?!@three-studio\/)/.test(fault));
      expect(faults).toEqual([]);
    });

    it('read nothing that Vite alone defines: it fills that in for the pages below, and another bundler leaves them to throw', async () => {
      const ours = join(outside, 'node_modules/@three-studio');
      const scripts = (await readdir(ours, { recursive: true })).filter((path) => /\bdist\b.*\.m?js$/.test(path));
      const texts = await Promise.all(scripts.map((path) => readFile(join(ours, path), 'utf8')));
      expect(scripts.filter((_path, index) => /\bimport\.meta\.(env|hot|glob)\b/.test(texts[index] ?? ''))).toEqual([]);
    });

    it('build in Node what the command line builds, from a scene that holds every component type', async () => {
      await bin('three-studio-cli', 'build', join(work, 'Outside'), '--out', join(work, 'again'));
      const [built, again] = await Promise.all(['built', 'again'].map((name) => readFile(join(work, name, 'files.json'), 'utf8')));
      expect(again).toBe(built);
    });
  });

  // As the performance harness, which this borrows its Chrome from: on the Mac, in a window behind the others.
  describe.runIf(process.platform === 'darwin')('drawn in Chrome', () => {
    let server: StaticServer | null = null;

    beforeAll(async () => {
      const site = join(folder, 'site');
      // With no setting of Vite's: a package that needed one would ask it of everyone.
      const bundled = (page: string): Promise<string> => bin('vite', 'build', page, '--base', './', '--outDir', join(site, page), '--logLevel', 'error');
      await Promise.all([bundled('game'), bundled('window')]);
      await cp(join(work, 'built/game'), join(site, 'game/game'), { recursive: true });
      await cp(join(work, 'answers.json'), join(site, 'window/answers.json'));
      await cp(join(work, 'built'), join(site, 'built'), { recursive: true });
      // Asked for by Chrome alone, for a page that names no icon.
      await writeFile(join(site, 'favicon.ico'), '');
      server = await serveFolder(site);
    });

    afterAll(() => server?.close());

    it.each([
      ['game', 'the page of the runtime’s README'],
      ['window', 'the editor’s window, on a host in memory'],
      ['built', 'the build, once its Play is clicked'],
    ])('%s: %s', async (page) => {
      const chrome = await launchChrome(folder);
      try {
        const { session, errors } = chrome;
        const warnings: string[] = [];
        session.on('Runtime.consoleAPICalled', ({ type, args }) => {
          if (type === 'warning') warnings.push(JSON.stringify(args));
        });
        // What Chrome says itself: a file that is not there, a shader refused.
        session.on('Log.entryAdded', ({ entry }) => void warnings.push(JSON.stringify(entry)));
        await session.send('Log.enable');
        await session.send('Page.navigate', { url: `${server?.url}${page}/` });

        let drawn = false;
        for (const end = Date.now() + 15_000; !drawn && Date.now() < end; ) drawn = (await coloursDrawn(session)) > 500;
        // A second more, for what goes wrong once it is drawn.
        await delay(1000);
        if (PICTURES !== undefined) {
          await mkdir(PICTURES, { recursive: true });
          await writeFile(join(PICTURES, `${page}.png`), Buffer.from(await picture(session), 'base64'));
        }
        // All three at once: what a page that drew nothing said is why.
        expect({ drawn, errors, warnings }).toEqual({ drawn: true, errors: [], warnings: [] });
      } finally {
        await chrome.close();
      }
    });
  });
});

/** The page as it is shown, or a part of it, as a PNG in base 64. */
async function picture(session: CdpSession, clip?: Record<string, unknown>): Promise<string> {
  return stringAt(await session.send('Page.captureScreenshot', { format: 'png', ...(clip === undefined ? {} : { clip }) }), 'data');
}

/**
 * How many colours the page's largest canvas shows: one, for a game that runs
 * with no fault and draws nothing. None while there is no canvas; and a build's
 * *Play* is clicked as soon as it is offered.
 */
async function coloursDrawn(session: CdpSession): Promise<number> {
  const clip = await runInPage(session, canvasShown, null);
  if (!isRecord(clip)) return 0;
  const colours = await runInPage(session, coloursOf, await picture(session, clip));
  return typeof colours === 'number' ? colours : 0;
}

function canvasShown(): unknown {
  const play = document.querySelector<HTMLButtonElement>('#start');
  if (play !== null && !play.hidden) play.click();
  const [box] = [...document.querySelectorAll('canvas')].map((canvas) => canvas.getBoundingClientRect()).sort((a, b) => b.width - a.width);
  if (box === undefined || box.width === 0 || box.height === 0) return null;
  return { x: box.x, y: box.y, width: box.width, height: box.height, scale: 0.25 };
}

async function coloursOf(png: string): Promise<number> {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  if (context === null) return 0;
  context.drawImage(image, 0, 0);
  return new Set(new Uint32Array(context.getImageData(0, 0, image.width, image.height).data.buffer)).size;
}
