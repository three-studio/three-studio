/**
 * The `ts`, `tsx` and `html` blocks of a README, each under the name its first
 * line gives it — `// main.ts`, `<!-- index.html -->` —, so that one can name
 * another; else numbered.
 */
export function examplesIn(readme: string): ReadonlyMap<string, string> {
  const examples = new Map<string, string>();
  for (const [, language = '', code = ''] of readme.matchAll(/^```(tsx?|html)\n(.*?)^```$/gms)) {
    const name = /^(?:\/\/|<!--) ([\w-]+\.(?:tsx?|html))(?: -->)?\n/.exec(code)?.[1] ?? `example-${examples.size + 1}.${language}`;
    examples.set(name, code);
  }
  return examples;
}
