import { describe, expect, it } from 'vitest';
import { withExtensions } from '../declarations.ts';

/** Declarations standing beside each other: what a relative path may name. */
const files: ReadonlySet<string> = new Set(['./schema', './kinds/index', '../kind', './Panel.config']);
const rewritten = (source: string): string => withExtensions(source, (path) => files.has(path));

describe("a declaration's paths", () => {
  it('get their extension wherever one is written: a from, an import(), a module augmented', () => {
    expect(
      rewritten(
        [
          "import type { Field } from './schema';",
          "import './schema';",
          "export { type Kind } from '../kind';",
          "export * from './kinds';",
          "export declare const load: () => Promise<typeof import(\"./schema\")>;",
          "declare module '../kind' {\n    interface Kinds {\n        sound: Kind;\n    }\n}",
        ].join('\n'),
      ),
    ).toBe(
      [
        "import type { Field } from './schema.js';",
        "import './schema.js';",
        "export { type Kind } from '../kind.js';",
        "export * from './kinds/index.js';",
        "export declare const load: () => Promise<typeof import(\"./schema.js\")>;",
        "declare module '../kind.js' {\n    interface Kinds {\n        sound: Kind;\n    }\n}",
      ].join('\n'),
    );
  });

  it('are the only thing touched: a package keeps its name, a comment and a string their words', () => {
    const source = [
      "import { Mesh } from 'three/webgpu';",
      "import type { SceneDoc } from '@three-studio/core';",
      "/** `declare module './schema'` adds to it. */",
      "declare module '@three-studio/core' {\n    interface ComponentTypes {\n        spark: './schema';\n    }\n}",
      'declare global {\n    interface Window {\n        studio: SceneDoc;\n    }\n}',
      'export {};',
    ].join('\n');

    expect(rewritten(source)).toBe(source);
  });

  it('read a dot in a file\'s name as part of it, and refuse a path that names no declaration', () => {
    expect(rewritten("export * from './Panel.config';")).toBe("export * from './Panel.config.js';");
    expect(() => rewritten("export * from './gone';")).toThrow('./gone names no declaration');
  });
});
