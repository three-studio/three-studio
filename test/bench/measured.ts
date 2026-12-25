import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { activateCore, isRecord, type Registry } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';
import { manifestsIn, type Manifest } from '../../tools/packages/manifests.ts';
import { MODULES } from '../../workspace-aliases';
import type { Feature } from './feature';
import { FEATURES } from './features';
import { base } from './features/base';
import type { ModuleBench } from './moduleBench';

/** The layers a module is read at with no page: its editor part is for a window. */
const LAYERS = ['core', 'runtime', 'backend'] as const;

/** What is measured alone: a feature of the kernel, or a module, with what each of its parts registers. */
export interface Measured extends Feature {
  readonly parts?: ReadonlyMap<(typeof LAYERS)[number], (registries: object) => void>;
}

/** The kernel's features, then the modules, read from disk: adding one edits no file here. */
export async function everythingMeasured(): Promise<readonly Measured[]> {
  return [...FEATURES, ...(await Promise.all(MODULES.map(({ id }) => moduleOnDisk(id))))];
}

const root = fileURLToPath(new URL('../../', import.meta.url));

async function moduleOnDisk(id: string): Promise<Measured> {
  const folder = `modules/${id}`;
  const file = async (path: string): Promise<Record<string, unknown>> => {
    const exported: unknown = existsSync(`${root}${folder}/${path}`) ? await import(`${root}${folder}/${path}`) : undefined;
    return isRecord(exported) ? exported : {};
  };
  const parts = new Map<(typeof LAYERS)[number], (registries: object) => void>();
  for (const layer of LAYERS) {
    const { activate } = await file(`src/${layer}/index.ts`);
    if (typeof activate === 'function') parts.set(layer, (registries) => void activate(registries));
  }
  const { bench } = await file('test/bench.ts');
  if (parts.has('runtime') && !isBench(bench)) throw new Error(`${folder}/test/bench.ts exports no \`bench\`.`);

  const manifests = [...manifestsIn(root, 'packages'), ...manifestsIn(root, 'modules')];
  const neededBy = (packages: readonly Manifest[]): string[] => packages.flatMap(({ needs }) => [...needs.keys()]);
  const declared = neededBy(manifests.filter((manifest) => manifest.folder === folder));
  const others = neededBy(manifests.filter((manifest) => manifest.folder !== folder));
  const own = declared.filter((name) => !name.startsWith('@three-studio/') && !others.includes(name));
  return {
    id,
    registers: [],
    sources: [`${folder}/src`, ...own.map((name) => `node_modules/${name}`)],
    needs: [
      ...MODULES.map((module) => module.id).filter((need) => declared.includes(`@three-studio/${need}`)),
      ...(isBench(bench) ? (bench.needs ?? []) : []),
    ],
    ...(isBench(bench) && { bench }),
    parts,
  };
}

function isBench(value: unknown): value is ModuleBench {
  return (
    isRecord(value) &&
    typeof value['unit'] === 'function' &&
    isRecord(value['count']) &&
    typeof value['settleFrames'] === 'number' &&
    typeof value['bytesPerFrame'] === 'number'
  );
}

/**
 * The registries of a game with this feature alone: the kernel, less the
 * features it does not run on, and the modules it does.
 */
export function registriesAlone(id: string, all: readonly Measured[]): RuntimeRegistries {
  const kept = new Set<Measured>();
  const keep = (wanted: string): void => {
    const feature = all.find((candidate) => candidate.id === wanted);
    if (feature === undefined) throw new Error(`Nothing measured is called "${wanted}".`);
    for (const need of feature.needs) keep(need);
    kept.add(feature);
  };
  keep(base.id);
  keep(id);

  const refused = new Set(all.filter((feature) => !kept.has(feature)).flatMap(({ registers }) => registers));
  const registries = createRuntimeRegistries();
  refuse(registries.components, refused);
  refuse(registries.assetKinds, refused);
  refuse(registries.importers, refused);
  refuse(registries.systems, refused);
  refuse(registries.behaviours, refused);
  refuse(registries.subsystems, refused);
  refuse(registries.scriptMembers, refused);

  activateCore(registries);
  for (const { parts } of kept) parts?.get('core')?.(registries);
  activateRuntime(registries);
  for (const { parts } of kept) parts?.get('runtime')?.(registries);
  return registries;
}

/** Has a registry pass over the ids refused: the kernel's activation registers all of its features. */
function refuse<Id extends string, Entry extends { readonly id: Id }>(
  registry: Registry<Id, Entry>,
  refused: ReadonlySet<string>,
): void {
  const register = registry.register.bind(registry);
  registry.register = (entry) => (refused.has(entry.id) ? { dispose: () => {} } : register(entry));
}
