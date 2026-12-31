import { assertDefined } from '@three-studio/core';

/*
 * How a test reads what a source file imports, without running it: the
 * architecture test's rules, the packages' manifests, and the probe module's
 * test, which holds it to the entry points a module may use.
 */

/*
 * A static `import`/`export … from`, anchored to the start of its line.
 *
 * The anchor is the whole guard, and it replaces a subtler one. The scan this
 * came from matched anywhere after whitespace, so it read module specifiers out
 * of ordinary strings: five of them in this repo, including the two template
 * literals in `packages/project/src/scripts/scripts.ts` that *generate* a user script —
 * which made the desktop app look like it imported `@three-studio/runtime` when
 * it only prints that line into someone else's bundle — and a comment in
 * `Reconciler.ts` reading `… from "nothing built yet"`. A declaration can only
 * appear at the top of a statement, so requiring it to open its line costs
 * nothing and ends the whole category.
 *
 * `[^'";]*?` spans the `{ … }` clause and any newlines inside it, and stops at
 * the first quote — which, in a declaration, is always the specifier.
 */
const STATIC_IMPORT = /^[ \t]*(?:import|export)\s+(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/gm;

/** `import('…')`. A deferred edge is still an edge. */
const DYNAMIC_IMPORT = /\bimport\s*\(\s*['"]([^'"]+)['"]/g;

/** Every specifier a source imports or re-exports, statically or not. */
export function specifiersIn(src: string): string[] {
  const found: string[] = [];
  for (const pattern of [STATIC_IMPORT, DYNAMIC_IMPORT]) {
    const re = new RegExp(pattern.source, pattern.flags);
    for (let m = re.exec(src); m !== null; m = re.exec(src)) {
      found.push(assertDefined(m[1], 'the specifier of a matched import'));
    }
  }
  return found;
}

/** The package a bare specifier names: `three/webgpu` is `three`, `@scope/name/deep` is `@scope/name`. */
export function packageOf(spec: string): string {
  const segments = spec.split('/');
  return (spec.startsWith('@') ? segments.slice(0, 2) : segments.slice(0, 1)).join('/');
}
