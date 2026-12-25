import { describe, expect, it } from 'vitest';
import { examplesIn } from '../examples.ts';

describe('the examples of a README', () => {
  it('are its ts, tsx and html blocks, each under the file its first line names, else numbered', () => {
    const readme = [
      '# Sparks',
      '```bash',
      'npm install sparks',
      '```',
      '```ts',
      '// registries.ts',
      "import { sparks } from 'sparks';",
      '',
      'export const registries = sparks();',
      '```',
      'Then:',
      '```tsx',
      "import './sparks.css';",
      '// main.tsx is not named here: this is its second line.',
      '```',
      '```ts',
      'export {};',
      '```',
      '```html',
      '<!-- index.html -->',
      '<!doctype html>',
      '```',
      '',
    ].join('\n');

    expect([...examplesIn(readme)]).toEqual([
      ['registries.ts', "// registries.ts\nimport { sparks } from 'sparks';\n\nexport const registries = sparks();\n"],
      ['example-2.tsx', "import './sparks.css';\n// main.tsx is not named here: this is its second line.\n"],
      ['example-3.ts', 'export {};\n'],
      ['index.html', '<!-- index.html -->\n<!doctype html>\n'],
    ]);
  });

  it('are none in a README that shows no code, or only what a shell runs', () => {
    expect(examplesIn('# Sparks\n\n```bash\nnpm install sparks\n```\n').size).toBe(0);
  });
});
