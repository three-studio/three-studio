import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  ASSETS_DIR,
  createEmptyScene,
  insertEntity,
  serializeScene,
  type EntityId,
  type EntityTemplate,
  type SceneId,
} from '@three-studio/core';
import { createProject } from '@three-studio/project';
import { baseScene } from '../../../test/bench/moduleBench';
import type { Measured } from '../../../test/bench/measured';
import { projectHost } from '../registries';
import { assetAt } from './projects';

/** A scene of the `modules` recipe: the base scene, and what one feature puts in it. */
export interface ModuleScene {
  /** The feature's. */
  readonly id: string;
  readonly sceneId: SceneId;
  /** What is no unit of the feature's, and stays when they are destroyed. */
  readonly stays: readonly EntityId[];
  readonly units: number;
}

/**
 * Writes the `modules` recipe's project into `parent`: one scene per feature
 * that has something to put in one, as its bench says, and the files the
 * benches name.
 */
export async function writeModulesProject(
  parent: string,
  measured: readonly Measured[],
): Promise<{ readonly path: string; readonly scenes: readonly ModuleScene[] }> {
  const host = projectHost();
  const project = await createProject(host, 'Modules', parent);
  const files = measured.flatMap(({ bench }) => bench?.files?.() ?? []);
  for (const { path, contents } of files) {
    const file = join(project.path, ASSETS_DIR, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  const { manifest } = await project.listAssets();
  /** A scene's text, each file named by the id the project gave it in place of its bench's. */
  const named = (text: string): string =>
    files.reduce((json, { assetId, path }) => {
      const { id } = assetAt(manifest, `${ASSETS_DIR}/${path}`);
      return json.replaceAll(JSON.stringify(assetId), JSON.stringify(id));
    }, text);

  const scenes: ModuleScene[] = [];
  for (const { id, bench, environment } of measured) {
    if (bench === undefined && environment === undefined) continue;
    const scene = createEmptyScene();
    Object.assign(scene.environment, environment);
    const place = (template: EntityTemplate): void => void insertEntity(scene, template, null);
    for (const template of [...baseScene(host.registries), ...(bench?.around?.() ?? [])]) place(template);
    const stays = [...scene.entities.keys()];
    const units = bench?.count.app ?? 0;
    for (let index = 0; index < units; index += 1) if (bench) place(bench.unit(index));
    const made = await project.createScene(id, named(serializeScene(host.registries, scene)));
    scenes.push({ id, sceneId: made.scene.id, stays, units });
  }
  return { path: project.path, scenes };
}
