import type { AssetId, Disposable } from '@three-studio/core';
import type { AssetCache } from '@three-studio/runtime';
import type { Object3D } from 'three/webgpu';
import { modelLoader } from '../loader';
import { describeNodes, resolveNode, type ModelShape } from './nodes';

/** A placement of a model, and what keeps the file loaded while it is drawn. */
export interface ModelHold extends Disposable {
  /**
   * The whole file or one node of it, cloned for this placement alone: its
   * geometry, materials and images are the file's, shared by every hold. `null`
   * for a file that cannot be read, and for a node it does not have.
   */
  readonly object: Promise<Object3D | null>;
  /** The same, at once, when the file was already there. */
  readonly landed: Object3D | null;
}

/** Which node of a file: its path, and the name it goes by when the path no longer resolves. */
export interface ModelNodeRef {
  readonly path: string;
  readonly name: string;
}

/**
 * A placement of a model of the project: the whole file, or one node of it.
 *
 * A node is cloned **without its descendants**. Each node of an unpacked model
 * is an entity of its own drawing its own node, so cloning the subtree would
 * draw every child twice. Its local transform is reset too: it was lifted onto
 * the entity that replaces the node, and leaving it here as well would place the
 * piece twice as far along. And a clone of the one node rather than of the whole
 * file: a two-hundred-node model unpacked would otherwise deep-clone itself two
 * hundred times to keep one node of each.
 */
export function holdModel(cache: AssetCache, assetId: AssetId, node: ModelNodeRef | null): ModelHold {
  const file = cache.hold(modelLoader, assetId);
  const placed = (master: Object3D | null): Object3D | null => {
    if (master === null) return null;
    return node === null ? master.clone(true) : nodeOf(assetId, master, node);
  };
  const there = file.landed;
  const landed = placed(there);
  return {
    object: there === null ? file.value.then(placed) : Promise.resolve(landed),
    landed,
    dispose: file.dispose,
  };
}

/**
 * The shape of a model file, as plain data, held for the read alone; `null` for
 * one that cannot be read.
 *
 * The file itself never leaves the cache — a caller holding it could edit the
 * object every clone in the project shares —, and what is read is the tree as
 * its import dressed it, which is the one a placement's node is looked for in.
 */
export async function modelShape(cache: AssetCache, assetId: AssetId): Promise<ModelShape | null> {
  const { value, dispose } = cache.hold(modelLoader, assetId);
  try {
    const master = await value;
    return master === null ? null : describeNodes(master);
  } finally {
    dispose();
  }
}

/** One node of a model, cloned without its descendants and with its local transform reset. */
function nodeOf(assetId: AssetId, master: Object3D, { path, name }: ModelNodeRef): Object3D | null {
  const found = resolveNode(master, path, name);
  if (found === null) {
    console.warn(`[assets] ${assetId} has no node "${path}"${name === '' ? '' : ` (${name})`}; nothing drawn.`);
    return null;
  }

  const clone = found.clone(false);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  return clone;
}
