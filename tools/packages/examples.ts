/**
 * The `ts` and `tsx` blocks of a README, each under the name its first line
 * gives it — `// main.ts` —, so that one can import another; else numbered.
 */
export function examplesIn(readme: string): ReadonlyMap<string, string> {
  const examples = new Map<string, string>();
  for (const [, language = '', code = ''] of readme.matchAll(/^```(tsx?)\n(.*?)^```$/gms)) {
    const name = /^\/\/ ([\w-]+\.tsx?)\n/.exec(code)?.[1] ?? `example-${examples.size + 1}.${language}`;
    examples.set(name, code);
  }
  return examples;
}
