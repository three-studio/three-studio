import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { activateCore, isRecord, type Registry } from '@three-studio/core';
import { activateRuntime, createRuntimeRegistries, type RuntimeRegistries } from '@three-studio/runtime';
import { MODULES } from '../../workspace-aliases';
import type { Feature } from './feature';
import { FEATURES } from './features';
import { base } from './features/base';
import type { ModuleBench } from './moduleBench';

type Layer = 'core' | 'runtime';

/** What is measured alone: a feature of the kernel, or a module, with what each of its parts registers. */
export interface Measured extends Feature {
  readonly parts?: ReadonlyMap<Layer, (registries: RuntimeRegistries) => void>;
}

/** The kernel's features, then the modules, read from disk: adding one edits no file here. */
export async function everythingMeasured(): Promise<readonly Measured[]> {
  return [...FEATURES, ...(await Promise.all(MODULES.map(({ id }) => moduleOnDisk(id))))];
}

const modulesDir = fileURLToPath(new URL('../../modules/', import.meta.url));

async function moduleOnDisk(id: string): Promise<Measured> {
  const folder = `${modulesDir}${id}`;
  const file = async (path: string): Promise<Record<string, unknown>> => {
    const exported: unknown = existsSync(`${folder}/${path}`) ? await import(`${folder}/${path}`) : undefined;
    return isRecord(exported) ? exported : {};
  };
  const parts = new Map<Layer, (registries: RuntimeRegistries) => void>();
  for (const layer of ['core', 'runtime'] as const) {
    const { activate } = await file(`src/${layer}/index.ts`);
    if (typeof activate === 'function') parts.set(layer, (registries) => void activate(registries));
  }
  const { bench } = await file('test/bench.ts');
  if (parts.has('runtime') && !isBench(bench)) throw new Error(`modules/${id}/test/bench.ts exports no \`bench\`.`);
  const manifest: unknown = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
  const declared = isRecord(manifest) ? [manifest['dependencies'], manifest['peerDependencies']].filter(isRecord) : [];
  return {
    id,
    registers: [],
    sources: [`modules/${id}/src`],
    needs: MODULES.map((module) => module.id).filter((need) => declared.some((block) => `@three-studio/${need}` in block)),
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
