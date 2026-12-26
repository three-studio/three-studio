/*
 * The chunks the player is built in. Rollup cuts them, one per part of a module
 * since each is an `import()`, with no rule of ours; they are only named here,
 * for whoever opens a build's folder.
 */

/** A chunk's name: the module's part it holds — `physics.runtime` —, or its npm package. */
export function chunkName({ moduleIds, name }: { readonly moduleIds: readonly string[]; readonly name: string }): string {
  // What the others were loaded for comes last.
  const file = moduleIds.at(-1) ?? '';
  const [, id, part] = /\/modules\/([^/]+)\/src\/([^/]+)\//.exec(file) ?? [];
  if (id !== undefined && part !== undefined) return `${id}.${part}`;
  return /.*\/node_modules\/(?:@[^/]+\/)?([^/]+)\//.exec(file)?.[1] ?? name;
}
