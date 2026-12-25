import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  ASSETS_DIR,
  assertDefined,
  createEmptyScene,
  renderingBatching,
  setComponentsOf,
  type AssetId,
  type EntityTemplate,
  type Libraries,
  type SceneDoc,
} from '@three-studio/core';
import {
  AssetCache,
  NULL_ASSET_RESOLVER,
  StudioTime,
  World,
  publishScriptApi,
  scriptClassesOf,
  scriptTypings,
  type RuntimeRegistries,
  type ScriptClasses,
} from '@three-studio/runtime';
import { vi } from 'vitest';
import { settingsWith } from '../../../packages/core/test/fixtures';
import { writeScriptTsconfig } from '../../../packages/project/src/scriptConfig';
import { writeScriptTypings } from '../../../packages/project/src/scripts/scripts';
import { buildScripts } from '../../../packages/project/test/scan';
import { standInCanvas } from '../../../packages/runtime/test/physics/rig';
import { builtInRegistries } from './registries';

/*
 * Scripts as an author has them, end to end: written against the typings the
 * editor writes into a project, compiled by `tsc --strict`, bundled as Play
 * bundles them, and run in a play world for two seconds.
 */

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** What an author's scripts came to. */
interface AuthoredScripts {
  /** What the compiler refused of them, or an empty text. */
  readonly refused: string;
  readonly classes: ScriptClasses;
  /** The id of the script whose class has this name. */
  readonly idOf: (name: string) => AssetId;
}

/** These sources, by file name, in a project whose typings are these registries', compiled and bundled. */
export async function authoredScripts(registries: RuntimeRegistries, sources: Readonly<Record<string, string>>): Promise<AuthoredScripts> {
  const project = await mkdtemp(join(tmpdir(), 'studio-facade-'));
  const folder = join(project, ASSETS_DIR, 'scripts');
  await mkdir(folder, { recursive: true });
  for (const [name, source] of Object.entries(sources)) await writeFile(join(folder, name), source, 'utf8');
  await writeScriptTsconfig(project);
  await writeScriptTypings(project, scriptTypings(registries));

  // As an author's editor checks it: the project's own config, strict.
  const compiler = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
  const compiled = await run(process.execPath, [compiler, '--noEmit', '-p', join(project, 'tsconfig.json')]).catch(
    (cause: { stdout?: string; stderr?: string }) => cause,
  );

  const { code, errors } = await buildScripts(builtInRegistries(), project);
  if (errors.length > 0) throw new Error(`The scripts did not bundle: ${JSON.stringify(errors)}`);
  publishScriptApi();
  const classes = scriptClassesOf(
    await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`),
  );
  return {
    refused: `${compiled.stdout ?? ''}${compiled.stderr ?? ''}`,
    classes,
    idOf: (name) => assertDefined([...classes].find(([, type]) => type.name === name)?.[0], `the id of ${name}`),
  };
}

/** What two seconds of a game of these entities logged, and what it warned of beside its missing camera and lights. */
export async function playedLog(
  registries: RuntimeRegistries,
  game: { readonly templates: readonly EntityTemplate[]; readonly scripts: ScriptClasses; readonly libraries?: Libraries },
): Promise<{ readonly logged: readonly string[]; readonly warnings: readonly string[] }> {
  const { templates, scripts, libraries = new Map() } = game;
  const document: SceneDoc = {
    ...createEmptyScene(),
    entities: new Map(templates.map(({ entity }) => [entity.id, entity])),
    rootOrder: templates.map(({ entity }) => entity.id),
  };
  for (const { entity, components } of templates) setComponentsOf(document, entity.id, components);

  const logged: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
  const world = await World.play({
    time: new StudioTime(),
    document,
    registries,
    scripts,
    libraries,
    assets: new AssetCache(registries, { resolver: NULL_ASSET_RESOLVER, idleBudgetBytes: 0 }),
    settings: settingsWith([renderingBatching, false]),
    element: standInCanvas().element,
  });
  try {
    for (let frame = 0; frame < 120; frame += 1) world.frame(1 / 60);
  } finally {
    world.dispose();
    vi.restoreAllMocks();
  }
  return { logged, warnings: world.warnings.filter((warning) => !/camera|lights/.test(warning)) };
}
