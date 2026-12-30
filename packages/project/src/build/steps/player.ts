import { readFile } from 'node:fs/promises';
import { BUILD_LAYOUT, encodePath } from '@three-studio/core';
import { AssetError } from '../../assets/assetFiles';
import { insertIntoHead } from '../../game/insertIntoHead';
import { escapeAttribute, setTitle } from '../html';
import type { BuildPlan } from '../buildPlan';
import { PLAYER_MODULES, type PlayerModule } from '../playerModules';
import { walkFiles } from '../walk';

/** The player an export ships from: its folder, and what each of its modules is. */
export interface Player {
  readonly folder: string;
  readonly modules: readonly PlayerModule[];
}

/** What the page of a build says of its own. */
export interface Page {
  readonly title: string;
  /** The URL the build is served from, `''` for the page's own. */
  readonly base: string;
  /** What the game reads before its first frame, by path beside the page. */
  readonly awaited: readonly string[];
}

/**
 * The prebuilt player: every file of its folder but those of the modules the
 * build does without, with what this build is written into the page.
 *
 * The player arrives as a directory, so the exporter never names its files one
 * by one — they are a walk of the folder. A walk is right *here* where it was
 * wrong over the output folder: this one holds the player and nothing else, the
 * output folder holds whatever the author keeps beside the build.
 *
 * The page is planned from the pristine one every time, which is what makes the
 * base removable: re-exporting with the field cleared leaves no tag behind from
 * the last one.
 */
export async function planPlayer(
  plan: BuildPlan,
  { folder, modules }: Player,
  carried: readonly { readonly id: string }[],
  page: Page,
): Promise<void> {
  const used = modules.filter(({ id }) => carried.some((module) => module.id === id));
  const first = new Set(used.flatMap(({ files }) => files));
  const kept = new Set([...first, ...used.flatMap(({ later }) => later)]);
  const listed = new Set(modules.flatMap(({ files, later }) => [...files, ...later]));

  for (const file of await walkFiles(folder)) {
    if (listed.has(file.path) && !kept.has(file.path)) continue;
    // What the player says of its modules is the export's to read. And a
    // `.DS_Store` a Finder window left beside it is not part of the player:
    // nothing Vite emits starts with a dot.
    if (file.path === PLAYER_MODULES || file.path.split('/').some((segment) => segment.startsWith('.'))) continue;
    if (file.path === BUILD_LAYOUT.page) {
      plan.addBytes(file.path, await pageOf(file.absolute, page, first), { kind: 'page' });
      continue;
    }
    // Beside the page, its own files — the icon. In `player/`, the engine.
    await plan.addFile(
      file.path,
      file.absolute,
      file.path.startsWith(`${BUILD_LAYOUT.player}/`) ? { kind: 'player' } : { kind: 'page' },
    );
  }
}

/**
 * The page, titled after the game, asking ahead for all its first frame waits
 * for, and pointed at the URL the build will be served from.
 *
 * One `<base>` rather than a rewrite of every URL: the page, the player bundle,
 * the JSON documents beside them, every asset and the script bundle are all
 * resolved against the document, so a single tag moves them together and cannot
 * fall out of step with a path added later. It goes first in `<head>`, because
 * it only governs the URLs that come after it.
 */
async function pageOf(file: string, { title, base, awaited }: Page, modules: ReadonlySet<string>): Promise<string> {
  const titled = setTitle(await readFile(file, 'utf8'), title);
  if (titled === null) {
    throw new AssetError('The web player page has no <head>, so it cannot be given a title.');
  }
  // After the title, not first: a browser looks for the page's charset in its
  // first 1,024 bytes, and Firefox starts over on a page that declares it later.
  const html = titled.replace(/<\/title>/i, (end) =>
    [end, ...[...modules].map(modulePreload), ...awaited.map(preload)].join('\n    '),
  );
  if (base === '') return html;
  // Escaped though `basePathProblem` already refused the characters that would
  // need it: see `escapeAttribute`.
  const tagged = insertIntoHead(html, `<base href="${escapeAttribute(base)}" />`);
  if (tagged === null) {
    throw new AssetError('The web player page has no <head>, so it cannot be given a base URL.');
  }
  return tagged;
}

/*
 * The player asks for a module once it has read the manifest, for the scene once
 * its modules are in, for the scripts once it has the scene: a round trip each,
 * on a network that is the slowest part of a first frame. Told by the page, a
 * browser has them on the way before the player runs.
 *
 * Each tag asks as the player will. By another way of asking — without
 * `crossorigin`, for what `fetch` reads —, a browser takes it for another file
 * and downloads it twice.
 */

const modulePreload = (path: string): string => `<link rel="modulepreload" crossorigin href="${hrefOf(path)}" />`;

/** A kind's one file that is a script is run by a classic `<script>`; anything else is fetched. */
const preload = (path: string): string =>
  `<link rel="preload" ${path.endsWith('.js') ? 'as="script"' : 'as="fetch" crossorigin'} href="${hrefOf(path)}" />`;

const hrefOf = (path: string): string => escapeAttribute(encodePath(path));
