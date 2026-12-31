import { describe, expect, it } from 'vitest';
import { inOrder, manifestOf } from '../manifests.ts';

describe('a package.json', () => {
  it('is read for its entries, what it takes from others, and the build it brings', () => {
    const manifest = manifestOf('modules/sparks', {
      name: '@three-studio/sparks',
      version: '1.2.0',
      exports: {
        './core': { types: './dist/core/index.d.ts', import: './dist/core/index.js' },
        './styles.css': './dist/styles.css',
      },
      scripts: { build: 'vite build', prepack: 'x' },
      dependencies: { nipplejs: '1.0.4' },
      peerDependencies: { '@three-studio/core': '1.2.0', three: '^0.185.0' },
      peerDependenciesMeta: { three: { optional: true } },
    });

    expect(manifest.exports).toEqual(
      new Map([
        ['./core', { file: './dist/core/index.js', types: './dist/core/index.d.ts' }],
        ['./styles.css', { file: './dist/styles.css', types: undefined }],
      ]),
    );
    expect(manifest.needs).toEqual(
      new Map([
        ['nipplejs', { range: '1.0.4', kind: 'dependency' }],
        ['@three-studio/core', { range: '1.2.0', kind: 'peer' }],
        ['three', { range: '^0.185.0', kind: 'optional peer' }],
      ]),
    );
    expect(manifest.build).toBe('vite build');
  });

  it('is refused by its place when it says no name, no version, or an entry nobody could import', () => {
    expect(() => manifestOf('packages/core', [])).toThrow('packages/core/package.json: is not an object');
    expect(() => manifestOf('packages/core', { version: '1.2.0' })).toThrow('packages/core/package.json: has no name');
    expect(() => manifestOf('packages/core', { name: 'core' })).toThrow('packages/core/package.json: has no version');
    expect(() => manifestOf('packages/core', { name: 'core', version: '1.2.0', exports: { '.': { types: './x.d.ts' } } })).toThrow(
      'packages/core/package.json: exports . gives no file to import',
    );
  });
});

describe('the order the packages are built in', () => {
  const named = (name: string, ...needs: string[]) =>
    manifestOf(`packages/${name}`, { name, version: '1.2.0', dependencies: Object.fromEntries(needs.map((need) => [need, '1.2.0'])) });
  const orderOf = (...manifests: ReturnType<typeof named>[]) => inOrder(manifests).map(({ name }) => name);

  it('puts each after what it declares, and by name those that need nothing of each other', () => {
    expect(orderOf(named('editor', 'ui', 'runtime'), named('ui'), named('runtime', 'core', 'three'), named('core'))).toEqual([
      'core',
      'runtime',
      'ui',
      'editor',
    ]);
  });

  it('refuses packages that need each other, by their names', () => {
    expect(() => inOrder([named('core'), named('sparks', 'trails'), named('trails', 'sparks', 'core')])).toThrow(
      'sparks, trails depend on each other',
    );
  });
});
