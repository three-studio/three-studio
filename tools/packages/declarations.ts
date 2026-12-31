import { parse } from '@babel/parser';
import { traverseFast, type Node, type StringLiteral } from '@babel/types';

/*
 * What the compiler leaves unsaid in a declaration.
 *
 * The sources import each other with no extension, as a bundler reads them, and
 * `tsc` writes each path into the declarations as it found it. Whoever installs
 * a package and resolves as Node does — what `tsc --init` writes — finds no file
 * at the end of one: every type behind it reads as `any`, and nothing is said,
 * since an error in a declaration is passed over while `skipLibCheck` is on.
 */

/** Where a node names a module: a `from`, an `import()` in a type, or a module it adds to. */
function specifierOf(node: Node): StringLiteral | null {
  switch (node.type) {
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
      return node.source;
    case 'ExportNamedDeclaration':
      return node.source ?? null;
    case 'TSImportType':
      return node.argument;
    case 'TSModuleDeclaration':
      return node.id.type === 'StringLiteral' ? node.id : null;
    default:
      return null;
  }
}

/**
 * A declaration with every relative path carried to its file. `declares` says
 * whether a path, less its extension, names a declaration beside this one.
 */
export function withExtensions(declaration: string, declares: (path: string) => boolean): string {
  const specifiers: StringLiteral[] = [];
  traverseFast(parse(declaration, { sourceType: 'module', plugins: [['typescript', { dts: true }]] }), (node) => {
    const specifier = specifierOf(node);
    if (specifier?.value.startsWith('.')) specifiers.push(specifier);
  });

  // From the last to the first, so that a position read before stays true.
  return specifiers
    .sort((a, b) => (b.start ?? 0) - (a.start ?? 0))
    .reduce((text, { value, start, end }) => {
      const file = [value, `${value}/index`].find(declares);
      if (file === undefined) throw new Error(`${value} names no declaration`);
      // Between its quotes, whichever they are.
      return `${text.slice(0, (start ?? 0) + 1)}${file}.js${text.slice((end ?? 0) - 1)}`;
    }, declaration);
}
